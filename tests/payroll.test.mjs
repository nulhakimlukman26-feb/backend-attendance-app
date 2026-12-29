import { it, expect } from 'vitest';
import withPayrollDb from './payroll-db.cjs';
import { computePay, allocateBonus } from '../src/modules/payroll/payrollRules.mjs';

it.skipIf(!process.env.SUA_TEST_PORT)(
  'protects the monthly archive, payments and order count under concurrent writes',
  async () => {
    await withPayrollDb(async ({ db, api, token, call, employeeId, periodKey }) => {
      const auth = 'Bearer ' + token('ADMIN');
      const policy = {
        microSmall: false,
        minimumYear: 2026,
        minimumWage: 5729876,
        shortDay: 6,
        breakMinutes: 60,
        bonusStatuses: ['TETAP'],
      };
      const put = await api
        .put('/api/v1/settings')
        .set('Authorization', auth)
        .send({ payrollPolicy: policy, notificationFromEmail: '', bonusPerOrder: 60 })
        .expect(200);
      expect(put.body.data.settings.payrollPolicy).toEqual(policy);
      const profile = '/api/v1/employees/' + employeeId;
      await api
        .patch(profile)
        .set('Authorization', auth)
        .send({ employmentStatus: 'Probation', probationPkwtt: true })
        .expect(422);
      const result = await api
        .patch(profile)
        .set('Authorization', auth)
        .send({ dailySalary: 85000 })
        .expect(200);
      expect(result.body.data.warnings[0]).toMatch(/di bawah UMP/);
      const spec = (await api.get('/api-docs.json').expect(200)).body;
      expect(spec.paths['/payroll/orders'].post).toBeTruthy();
      expect(spec.paths['/payroll/archives/{id}/cancel'].post).toBeTruthy();
      const input = {
        days: [
          { date: '2026-12-01', value: 1, checkIn: '10:35', checkOut: '21:36', lateMinutes: 95 },
          { date: '2026-12-02', value: 1, checkIn: '09:00', checkOut: '18:00', lateMinutes: 0 },
        ],
        benefits: {},
        roster: [{ id: employeeId, days: 2 }],
        targetDays: 26,
        yellow: 1,
        red: 0,
        rewardCount: 0,
        errorDeduction: 0,
      };
      const employee = (await db.Employee.findByPk(employeeId)).toJSON();
      const pay = computePay(employee, {}, input, allocateBonus(input.roster, 10, 60), [], '', '2026-12-31');
      const body = { periodKey, employeeId, input, payload: pay };
      await call('post','archive').send(body).expect(409);
      const period = await db.AttendancePeriod.create({companyId:employee.companyId,key:periodKey,periodStart:'2026-12-01',periodEnd:'2026-12-31'});
      await db.AttendanceRecord.bulkCreate(input.days.map(d=>({...d,periodId:period.id,companyId:employee.companyId,employeeId})));
      const order = { periodKey, count: 10 };
      await call('post', 'orders').send(order).expect(200);
      expect((await call('get', 'orders?periodKey=2026-12')).body.data.count).toBe(10);
      await call('post', 'orders', 'STAFF').send(order).expect(403);
      await call('post', 'archive')
        .send({ ...body, payload: { takeHomePay: 1 } })
        .expect(409);
      await call('post', 'snapshots')
        .send({
          ...body,
          payload: { manualAdjustments: [{ id: 'a', amount: 160000, type: 'DEDUCTION', name: 'Pinjaman' }] },
        })
        .expect(200);
      const saved = (await call('get', 'snapshots').expect(200)).body.data.snapshots[0];
      await call('post', 'archive')
        .send({ ...body, payload: { ...saved.payload, takeHomePay: 0 } })
        .expect(422);
      await call('post', 'snapshots').send(body).expect(200);
      const responses = await Promise.all([1, 2].map(() => call('post', 'archive').send(body)));
      expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
      const a = responses.find((r) => r.status === 200).body.data.archive;
      expect(a.payload.chargedMinutes).toBe(30);
      expect(a.payload.takeHomePay).toBe(pay.takeHomePay);
      await call('post', 'snapshots').send(body).expect(409);
      await call('post', 'orders').send(order).expect(409);
      await call('get', 'archives?companyId=other').expect(403);
      await call('get', 'archives?employeeId=other', 'STAFF').expect(403);
      const path = 'archives/' + a.id;
      await call('post', path + '/payment')
        .send({ periodKey, bank: 'BCA' })
        .expect(400);
      const payment = { periodKey, bank: 'BCA', transferDate: '2026-12-01' };
      await call('post', path + '/payment')
        .send(payment)
        .expect(200);
      await call('post', path + '/payment')
        .send(payment)
        .expect(409);
      const staff = (await call('get', 'archives', 'STAFF').expect(200)).body.data.archives;
      expect(staff[0].payment.bank).toBe('BCA');
      await call('post', path + '/cancel', 'HR')
        .send({ periodKey, reason: 'salah' })
        .expect(403);
      await call('post', path + '/cancel')
        .send({ periodKey, reason: ' ' })
        .expect(400);
      await call('post', path + '/cancel')
        .send({ periodKey, reason: 'uji' })
        .expect(200);
      expect((await call('get', 'archives')).body.data.archives).toHaveLength(0);
      expect((await db.PayslipArchive.findByPk(a.id)).payload).toEqual(a.payload);
      const second = await call('post', 'archive').send(body).expect(200);
      expect(second.body.data.archive.payload.slipNumber).toMatch(/V2$/);
      expect(await db.PayrollAction.count()).toBe(5);
    });
  },
  30000,
);
