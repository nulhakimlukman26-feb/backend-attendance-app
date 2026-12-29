import { it, expect } from 'vitest';
import withPayrollDb from './payroll-db.cjs';
import XLSX from 'xlsx';
import bcrypt from 'bcrypt';
import { jakartaToday } from '../src/modules/payroll/attendancePolicy.mjs';

it.skipIf(!process.env.SUA_TEST_PORT)(
  'session revocation, personal scope, locked leave balance and transfer history',
  async () => {
    await withPayrollDb(async ({ db, api, token, employeeId, companyId }) => {
      await db.sequelize.sync();
      await db.User.update(
        { passwordHash: await bcrypt.hash('synthetic-pass', 4) },
        { where: { id: 'STAFF' } },
      );
      await db.Company.create({ id: 'SECOND', name: 'PT Kedua' });
      await db.Employee.create({ id: 'OTHER', companyId, fullName: 'Lain' });
      await db.Employee.create({ id: 'OUTSIDE', companyId: 'SECOND', fullName: 'CV Lain' });
      await db.User.update({ companyRestricted: true }, { where: { id: 'HR' } });
      const req = (role, verb, path) =>
        api[verb]('/api/v1/' + path).set('Authorization', 'Bearer ' + token(role));
      const login = await api
        .post('/api/v1/auth/login')
        .set('X-Attendance-Client', 'web')
        .send({ username: 'worker', password: 'synthetic-pass' })
        .expect(200);
      expect(login.body.data.accessToken).toBeUndefined();
      expect(login.body.data.faceEnrollmentRequired).toBe(true);
      const cookies = login.headers['set-cookie'];
      expect(cookies.length).toBe(2);
      for (const cookie of cookies) expect(cookie).toMatch(/HttpOnly.*SameSite=Strict/);
      const session = (path) =>
        path
          .set(
            'Cookie',
            cookies.map((c) => c.split(';')[0]),
          )
          .set('X-Attendance-Client', 'web');
      const restored = await session(api.get('/api/v1/auth/me')).expect(200);
      expect(restored.body.data.faceEnrollmentRequired).toBe(true);
      const refreshed = await session(api.post('/api/v1/auth/refresh')).send({}).expect(200);
      expect(refreshed.body.data.faceEnrollmentRequired).toBe(true);
      await session(api.post('/api/v1/auth/logout')).send({}).expect(200);
      await session(api.get('/api/v1/auth/me')).expect(401);
      await session(api.post('/api/v1/auth/refresh')).send({}).expect(401);
      // A matching name is not a link, even for staff, and a link must belong to the active company.
      const unlinked = await db.User.create({
        username: 'unlinked',
        displayName: 'Karyawan Uji',
        role: 'STAFF',
        activeCompanyId: companyId,
        passwordHash: await bcrypt.hash('synthetic-pass', 4),
      });
      const signIn = await api.post('/api/v1/auth/login')
        .send({ username: unlinked.username, password: 'synthetic-pass' }).expect(200);
      expect(signIn.body.data.faceEnrollmentRequired).toBe(false);
      const current = () => api.get('/api/v1/auth/me')
        .set('Authorization', 'Bearer ' + signIn.body.data.accessToken).expect(200);
      expect((await current()).body.data.faceEnrollmentRequired).toBe(false);
      const renewal = await api.post('/api/v1/auth/refresh')
        .set('Cookie', signIn.headers['set-cookie'][0].split(';')[0]).send({}).expect(200);
      expect(renewal.body.data.faceEnrollmentRequired).toBe(false);
      await unlinked.update({ employeeId: 'OUTSIDE' });
      expect((await current()).body.data.faceEnrollmentRequired).toBe(false);
      await unlinked.destroy();
      await req('STAFF', 'get', 'employees/' + employeeId).expect(200);
      for (const path of [
        'employees/OTHER',
        'employees/OUTSIDE',
        'employees?companyId=SECOND',
        'payroll/archives?employeeId=OTHER',
        'attendance/records?employeeId=OTHER',
        'leave/OTHER/quota',
        'backup/export',
        'users',
        'companies/recap',
        'attendance/periods',
      ])
        await req('STAFF', 'get', path).expect(403);
      await req('HR', 'get', 'employees/OUTSIDE').expect(404);
      await req('HR', 'patch', 'employees/OUTSIDE').send({ fullName: 'wrong' }).expect(404);
      await req('HR', 'get', 'users').expect(403);
      await req('HR', 'post', 'employees/' + employeeId + '/transfers')
        .send({})
        .expect(403);
      await req('ADMIN', 'post', 'employees')
        .send({ fullName: 'Karyawan PT', companyId: 'SECOND' })
        .expect(201);
      await req('HR', 'post', 'employees').send({ fullName: 'Ditolak', companyId: 'SECOND' }).expect(403);
      await req('ADMIN', 'post', 'cards').send({ employeeId, yellow: 2 }).expect(200);
      await req('ADMIN', 'post', 'cards').send({ employeeId, red: 1 }).expect(200);
      expect((await req('STAFF', 'get', 'cards')).body.data.cards[0]).toMatchObject({
        employeeId,
        yellow: 2,
        red: 1,
      });
      expect((await req('STAFF', 'get', 'employees')).body.data.employees.map((e) => e.id)).toEqual([
        employeeId,
      ]);
      const flags = (await req('ADMIN', 'get', 'employees/data-review').expect(200)).body.data.flags;
      expect(flags.some((f) => f.source.includes('OTHER') && f.reason.includes('akun'))).toBe(true);
      await req('STAFF', 'get', 'employees/data-review').expect(403);
      const template = (company, clock, header = 'Tanggal Kehadiran:01-02-2025~28-02-2025') => {
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(
          wb,
          XLSX.utils.aoa_to_sheet([
            [header],
            ['User ID:', employeeId, 'Nama:', 'Karyawan Uji', 'Departemen:', 'HR', 'Perusahaan:', company],
            [1, 2],
            [clock],
            ['18:00'],
          ]),
          'Absensi',
        );
        return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
      };
      const upload = (...values) =>
        req('ADMIN', 'post', 'attendance/upload').attach('file', template(...values), 'kehadiran.xlsx');
      await upload('Simulasi', '09:00').expect(200);
      await upload('PT Kedua', '09:00').expect(422);
      await upload('Simulasi', '20:53').expect(422);
      await upload('Simulasi', '09:00', 'Tanpa periode').expect(400);
      expect((await db.AttendanceRecord.findOne({ where: { employeeId, date: '2025-02-01' } })).checkIn).toBe(
        '09:00',
      );
      expect((await req('ADMIN', 'get', 'attendance/upload-logs')).body.data.logs.length).toBeGreaterThan(0);
      const correction = { empName: 'Karyawan Uji', date: '2025-02-01', checkIn: '10:30', checkOut: '18:00' };
      await req('ADMIN', 'post', 'attendance/manual-override')
        .send({ ...correction, checkOut: '10:00' })
        .expect(422);
      await req('ADMIN', 'post', 'attendance/manual-override').send(correction).expect(200);
      expect((await db.AttendanceRecord.findOne({ where: { employeeId, date: '2025-02-01' } })).checkIn).toBe(
        '10:30',
      );
      await req('ADMIN', 'delete', 'attendance/manual-override').send(correction).expect(200);
      expect((await db.AttendanceRecord.findOne({ where: { employeeId, date: '2025-02-01' } })).checkIn).toBe(
        '09:00',
      );
      const backup = (await req('ADMIN', 'get', 'backup/export').expect(200)).body.data;
      await req('ADMIN', 'post', 'backup/import').send(backup).expect(422);
      backup.data.employees[0].fullName = 'Changed';
      await req('ADMIN', 'post', 'backup/import')
        .send({ ...backup, confirmed: true })
        .expect(200);
      expect((await db.Employee.findByPk(backup.data.employees[0].id)).fullName).not.toBe('Changed');
      await req('HR', 'post', 'companies/SECOND/activate').send({}).expect(403);
      await req('ADMIN', 'post', 'companies/SECOND/activate').send({}).expect(200);
      const profile = (await req('ADMIN', 'get', 'settings').expect(200)).body.data.settings;
      expect(profile.companyName).toBe('PT Kedua');
      expect(profile.companyAddress).toBe('');
      await req('ADMIN', 'put', 'settings')
        .send({ companyName: 'PT Kedua Baru', normalStart: '08:00' })
        .expect(200);
      expect((await db.Company.findByPk('SECOND')).name).toBe('PT Kedua Baru');
      await req('ADMIN', 'post', 'companies/DEMO/activate').send({}).expect(200);
      expect((await req('ADMIN', 'get', 'settings')).body.data.settings.normalStart).toBe('09:00');
      await req('ADMIN', 'patch', 'contract-types/PROBATION')
        .send({ label: 'Probation', benefits: { hasTHR: false, hasDailySalary: false } })
        .expect(200);
      expect((await req('STAFF', 'get', 'contract-types')).body.data.contractTypes[0].benefits.hasTHR).toBe(
        true,
      );
      const quotaPath = 'leave/' + employeeId + '/quota';
      await req('ADMIN', 'put', quotaPath)
        .send({ customQuota: 14, adjustment: 1, notes: 'Rahasia' })
        .expect(200);
      expect((await req('STAFF', 'get', quotaPath + '?date=2026-12-01')).body.data.quota).toBe(15);
      expect(JSON.stringify((await req('STAFF', 'get', 'settings')).body)).not.toContain('Rahasia');
      await req('ADMIN', 'put', quotaPath).send({ reset: true }).expect(200);
      await db.AppSetting.update(
        { workDays: { 0: false, 6: false }, leavePolicy: { defaultQuota: 3, minServiceYears: 1 } },
        { where: { companyId } },
      );
      const leave = {
        type: 'CUTI',
        startDate: '2026-12-18',
        endDate: '2026-12-21',
        status: 'APPROVED',
        totalDays: 1,
      };
      const submit = (body) => req('STAFF', 'post', 'leave').send({ ...leave, ...body });
      await submit({ employeeId: 'OTHER' }).expect(403);
      await submit({ endDate: '2027-01-01' }).expect(422);
      await submit({ endDate: '2026-12-17' }).expect(422);
      await submit({ startDate: '2024-02-01', endDate: '2024-02-02' }).expect(422);
      const results = await Promise.all([submit({}), submit({})]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
      const row = results.find((r) => r.status === 201).body.data.leave;
      expect(row).toMatchObject({ totalDays: 2, status: 'PENDING', employeeId });
      await submit({ startDate: '2026-12-22', endDate: '2026-12-23' }).expect(422);
      await req('ADMIN', 'patch', 'leave/' + row.id)
        .send({ status: 'APPROVED' })
        .expect(200);
      expect(
        (await req('STAFF', 'get', 'leave/' + employeeId + '/quota?date=2026-12-22')).body.data,
      ).toMatchObject({ quota: 3, used: 2, available: 1 });
      const period = await db.AttendancePeriod.create({
        companyId,
        key: '2025-01',
        label: 'Jan',
        periodStart: '2025-01-01',
        periodEnd: '2025-01-31',
      });
      await db.AttendanceRecord.create({
        periodId: period.id,
        companyId,
        employeeId,
        date: '2025-01-02',
        checkIn: '09:00',
        checkOut: '18:00',
      });
      const later = new Date(Date.parse(jakartaToday()) + 86400000).toISOString().slice(0, 10);
      await req('ADMIN', 'post', 'employees/OTHER/transfers')
        .send({ toCompanyId: 'SECOND', effectiveDate: later })
        .expect(201);
      const { applyDue } = await import('../src/modules/employees/transfers.js');
      await applyDue();
      expect((await db.Employee.findByPk('OTHER')).companyId).toBe(companyId);
      await db.EmployeeTransfer.update({ effectiveDate: jakartaToday() }, { where: { employeeId: 'OTHER' } });
      await Promise.all([applyDue(), applyDue()]);
      expect((await db.Employee.findByPk('OTHER')).companyId).toBe('SECOND');
      expect(await db.EmployeeTransfer.count({where:{employeeId:'OTHER'}})).toBe(1);
      const face = await db.FaceEnrollment.create({
        employeeId, companyId, enrolledBy: 'STAFF', sfaceTemplate: Buffer.alloc(512, 5),
      });
      const path = 'employees/' + employeeId + '/transfers';
      await req('ADMIN', 'post', path)
        .send({ toCompanyId: 'SECOND', effectiveDate: '2020-01-01' })
        .expect(422);
      await req('ADMIN', 'post', path)
        .send({ toCompanyId: 'SECOND', effectiveDate: jakartaToday() })
        .expect(201);
      expect((await req('ADMIN', 'get', path)).body.data.transfers).toHaveLength(1);
      expect((await db.Employee.findByPk(employeeId)).companyId).toBe('SECOND');
      expect((await db.User.findByPk('STAFF')).activeCompanyId).toBe('SECOND');
      const moved = await db.FaceEnrollment.findByPk(face.id);
      expect(moved.companyId).toBe('SECOND');
      expect(moved.sfaceTemplate).toBeUndefined();
      expect((await db.AttendanceRecord.findOne({ where: { employeeId } })).companyId).toBe(companyId);
    });
  },
  30000,
);
