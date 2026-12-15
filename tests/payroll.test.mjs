import { it, expect, describe } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { month, overlap, run, payment } = require('../src/modules/payroll/review');
const july = month('2026-07');
const day = (n, work = true) => ({
  date: '2026-07-' + n,
  kind: work ? 'kerja' : 'cuti',
  present: work ? 1 : 0,
  paid: 1,
  approval: 'CUTI-1',
  minutes: 0,
  ...(work && { in: '2026-07-' + n + 'T09:00', out: '2026-07-' + n + 'T18:00' }),
});
function person(employeeId = 'A') {
  return {
    employeeId,
    fullName: 'Contoh ' + employeeId,
    department: employeeId === 'A' ? 'Marketplace' : 'Gudang',
    jobTitle: 'Staf',
    reconciliation: 'HR-2',
    historySource: 'HR-1',
    components: [],
    jobs: [
      {
        start: '2026-07-30',
        joined: '2023-10-23',
        end: null,
        status: 'Tetap',
        effectiveFrom: '2026-07-30',
        effectiveTo: '2026-07-31',
        approved: true,
        source: 'SK-1',
        scheme: 'daily',
        rate: 85000,
        bonus: true,
        overtimeRate: 9000,
        attendanceSource: 'REC-1',
        days: [day(30), day(31)],
      },
    ],
  };
}
const input = (...people) => ({ approval: 'HR-FIN-1', people, bonus: { orders: 0, rate: 60 } });
const calc = (...people) =>
  run(
    '2026-07',
    input(...people),
    people.map((p) => p.employeeId),
  ).rows[0];
it('U01 excludes all three later starts', () => {
  const list = ['10-14', '10-19', '11-03'].map((start) => ({
    ...person(start),
    jobs: [{ start: '2026-' + start, end: null }],
  }));
  expect(
    run(
      '2026-07',
      input(...list),
      list.map((p) => p.employeeId),
    ),
  ).toMatchObject({ rows: [], total: 0 });
});
it('U02 inclusive bounds and explicit proration', () => {
  expect(['07-31', '08-01'].map((d) => !!overlap({ start: '2026-' + d, end: null }, july))).toEqual([
    true,
    false,
  ]);
  expect(['06-30', '07-01'].map((d) => !!overlap({ start: '2026-05-01', end: '2026-' + d }, july))).toEqual([
    false,
    true,
  ]);
  const p = person();
  Object.assign(p.jobs[0], {
    start: july.end,
    days: [day(31)],
    scheme: 'monthly',
    rate: 310000,
    numerator: 1,
    denominator: 31,
    proration: 'fixture',
  });
  expect(calc(p).net).toBe(10000);
});
it('U03 rehire, later change and missing start', () => {
  const p = person();
  p.jobs[0].end = july.end;
  p.jobs.push({ start: '2026-10-01', status: 'Kontrak', end: null });
  expect(calc(p).segments.map((s) => s.status)).toEqual(['Tetap']);
  p.jobs[0].start = null;
  expect(() => calc(p)).toThrow(/HR/);
});
it('U05 missing attendance versus approved paid leave', () => {
  const p = person();
  p.jobs[0].days = [];
  expect(() => calc(p)).toThrow(/presensi/);
  p.jobs[0].days = [day(30, false), day(31, false)];
  expect(calc(p)).toMatchObject({ present: 0, paid: 2, net: 170000 });
  p.components.push({ event: '30', date: '2026-07-30', type: 'absence', reason: 'cuti', amount: 500 });
  expect(() => calc(p)).toThrow();
});
it('U06 rejects malformed money with component name', () => {
  for (const rate of [null, '', 'NaN', NaN, Infinity, -1, '123', false]) {
    const p = person();
    p.jobs[0].rate = rate;
    expect(() => calc(p)).toThrow(/Tarif dasar/);
  }
});
it('U07 confirmed totals only', () => {
  const states = [[], [{ amount: 40000 }], [{ amount: 40000 }, { amount: 60000 }]].map(
    (c) => payment({ net: 100000 }, c).status,
  );
  expect(states).toEqual(['Belum dibayar', 'Dibayar sebagian', 'Lunas']);
});
it('U08 requires verified zero', () => {
  const p = person();
  p.jobs[0].rate = 0;
  expect(() => calc(p)).toThrow(/Nihil/);
  p.zeroReason = 'Verifikasi 1';
  expect(payment(calc(p), []).status).toBe('Nihil');
});
it('U09 both schemes across four statuses and conflicting rules', () => {
  for (const status of ['Tetap', 'Kontrak', 'Probation', 'Freelance']) {
    const p = person();
    p.jobs[0].status = status;
    expect(calc(p).net).toBe(170000);
    Object.assign(p.jobs[0], {
      scheme: 'monthly',
      rate: 300000,
      numerator: 1,
      denominator: 2,
      proration: 'SK',
    });
    expect(calc(p).net).toBe(150000);
    p.jobs.push(p.jobs[0]);
    expect(() => calc(p)).toThrow(/tumpang/);
  }
});
it('U10 dated overnight shift, reversed or unfinished shift', () => {
  const p = person(),
    d = p.jobs[0].days[0];
  Object.assign(d, { minutes: 186, in: '2026-07-30T20:53', out: '2026-07-31T01:11' });
  expect(calc(p).lines[1].amount).toBe(27900);
  for (const out of ['2026-07-30T20:11', null]) {
    d.out = out;
    expect(() => calc(p)).toThrow(/sif/);
  }
});
it('U11 company-wide weights, empty pool recipients and explicit remainder', () => {
  const a = person(),
    b = person('B');
  b.jobs[0].days[1] = day(31, false);
  const i = input(a, b);
  Object.assign(i.bonus, { orders: 101, source: 'SK' });
  const compute = () => run('2026-07', i, ['A', 'B']);
  expect(compute().rows.map((r) => r.lines.at(-1).amount)).toEqual([4040, 2020]);
  i.bonus.rate = 61;
  expect(compute).toThrow(/sisa/);
  i.bonus.remainder = ['A'];
  expect(compute().total).toBe(340000 + 6161);
  a.jobs[0].bonus = b.jobs[0].bonus = false;
  expect(compute).toThrow(/penerima/);
});
it('U12 adjustment signs, cancellation, duplicate and reason', () => {
  const p = person();
  p.jobs[0].rate = 500000;
  const original = calc(p);
  p.components = [
    { type: 'addition', event: '1', reason: 'bonus', amount: 100000 },
    { type: 'loan', event: '2', reason: 'kasbon', amount: 50000 },
  ];
  expect(calc(p).net).toBe(1050000);
  expect(original.net).toBe(1000000);
  p.components.push(p.components[0]);
  expect(() => calc(p)).toThrow();
  p.components.pop();
  p.components[0].amount = -1;
  expect(() => calc(p)).toThrow();
  p.components[0].amount = 1;
  p.components[0].reason = '';
  expect(() => calc(p)).toThrow();
});

describe.skipIf(!process.env.SUA_TEST_PORT)('MySQL isolated', () => {
  it('U07 U12 U13 U15 approval, correction, settlement, replay, access and audit', async () => {
    const port = Number(process.env.SUA_TEST_PORT);
    // Isolate schema per run. Use only a disposable local MySQL process.
    const schema = 'sua_test_' + require('crypto').randomBytes(6).toString('hex');
    expect(port).toBeGreaterThan(30000);
    const connection = await require('mysql2/promise').createConnection({
      host: '127.0.0.1',
      user: 'root',
      port,
    });
    await connection.query('CREATE DATABASE ' + schema);
    Object.assign(process.env, {
      DATABASE_URL: 'mysql://root@127.0.0.1:' + port + '/' + schema,
      JWT_SECRET: 'fixture',
      PAYROLL_REVIEWERS: 'C:hr',
      PAYROLL_FINANCE: 'C:fin',
    });
    const db = require('../src/models');
    if(db.sequelize.config.database!==schema || +db.sequelize.config.port!==port || db.sequelize.config.host!=="127.0.0.1")throw Error("Unisolated test database");
    const request = require('supertest'),
      jwt = require('jsonwebtoken');
    const app = require('express')();
    app.use(require('express').json(), require('../src/modules/payroll/payroll.routes'));
    try {
      for (const model of [
        db.RolePermission,
      db.Company,
        db.Employee,
        db.User,
        db.AttendancePeriod,
        db.AttendanceRecord,
        db.LeaveRecord,
        db.PayrollSnapshot,
        db.PayslipArchive,
      ])
        await model.sync();
      await require('../migrations/20261215000001-payroll-events').up(
        db.sequelize.getQueryInterface(),
        db.Sequelize,
      );
      await db.Company.create({ id: 'C', name: 'Contoh' });
      for (const id of ['A', 'B']) await db.Employee.create({ id, companyId: 'C', fullName: 'Contoh ' + id });
      const tokens = {};
      for (const [id, role] of [
        ['hr', 'HR'],
        ['fin', 'MANAGER'],
        ['staff', 'STAFF'],
        ['none', 'STAFF'],
      ]) {
        await db.User.create({
          id,
          username: id,
          passwordHash: 'fixture',
          activeCompanyId: 'C',
          role,
          employeeId: id === 'staff' ? 'A' : null,
        });
        tokens[id] = jwt.sign({ sub: id, role, companyId: 'C' }, 'fixture');
      }
      const api = async (user, path, body = {}, status = 200) => {
        const req =
          path === 'review'
            ? request(app)
                .get('/review')
                .query({ periodKey: '2026-07', ...body })
            : request(app)
                .post('/' + path)
                .send({ periodKey: '2026-07', ...body });
        const response = await req.set('Authorization', 'Bearer ' + tokens[user]);
        expect(response.status, response.text).toBe(status);
        return response.body.data;
      };
      const read = async () => (await api('staff', 'review')).versions;
      const p = person(),
        b = person('B');
      const body = { input: input(p, b), previous: 0, save: true, reason: 'fixture', requestId: 'one' };
      await api('hr', 'calculate', { ...body, input: input({ ...p, reconciliation: '' }, b) }, 422);
      await db.PayslipArchive.create({
        companyId: 'C',
        employeeId: 'A',
        id: 'old',
        periodKey: '2026-07',
        payload: { takeHomePay: 'NaN' },
      });
      expect((await api('hr', 'review')).legacy[0].issue).toContain('takeHomePay');
      const old = await api('hr', 'calculate', { ...body, requestId: 'old' });
      await db.LeaveRecord.create({
        id: 'L',
        companyId: 'C',
        employeeId: 'B',
        type: 'CUTI',
        status: 'APPROVED',
        startDate: '2026-07-31',
        endDate: '2026-07-31',
      });
      await api('fin', 'approve', { draftId: old.id }, 422);
      body.previous = old.id;
      const draft = await api('hr', 'calculate', body);
      expect(await api('hr', 'calculate', body)).toEqual(draft);
      expect(await read()).toEqual([]);
      await api('staff', 'approve', { draftId: draft.id }, 403);
      const v1 = await api('fin', 'approve', { draftId: draft.id });
      const first = (await read())[0];
      expect(first.rows).toHaveLength(1);
      expect(first.rows[0].segments[0].tenure).toBe('2 tahun 9 bulan 8 hari');
      await db.Employee.update({ dailySalary: 999 }, { where: { id: 'A' } });
      p.jobs[0].rate = 50000;
      const second = await api('hr', 'calculate', {
        ...body,
        previous: v1.id,
        requestId: 'two',
        reason: 'correction',
      });
      const v2 = await api('fin', 'approve', { draftId: second.id });
      expect((await read())[0]).toEqual(first);
      const status = async () => (await read())[1].rows[0].payment.status;
      expect(await status()).toBe('Belum dibayar');
      const pay = {
        employeeId: 'A',
        version: v2.id,
        amount: 40000,
        reference: 'BANK1',
        date: '2026-08-01',
        method: 'Bank',
      };
      await api('hr', 'payments', pay, 403);
      await api('fin', 'payments', { ...pay, instruction: true });
      expect(await status()).toBe('Dalam proses');
      expect((await read())[1].rows[0].payment.paid).toBe(0);
      await api('fin', 'payments', pay);
      expect(await status()).toBe('Dibayar sebagian');
      Object.assign(pay, { amount: 60000, reference: 'BANK2' });
      const [x, y] = await Promise.all([api('fin', 'payments', pay), api('fin', 'payments', pay)]);
      expect(x).toEqual(y);
      expect(await status()).toBe('Lunas');
      await api('fin', 'payments', { ...pay, amount: 1 }, 422);
      await api('staff', 'print', { employeeId: 'B', version: v1.id }, 403);
      await api('staff', 'print', { employeeId: 'A', version: v1.id });
      await api('none', 'review', {}, 403);
      await api('hr', 'review', { companyId: 'D' }, 403);
      await api('hr', 'archive', {}, 410);
      await api('fin', 'payments', { ...pay, reference: 'EXCESS' }, 422);
      await api('hr', 'calculate', { ...body, previous: v2.id, requestId: 'paid' }, 422);
      expect((await db.PayslipArchive.findByPk('old')).payload.takeHomePay).toBe('NaN');
      expect((await db.PayrollEvent.findAll()).map((e) => e.kind)).toEqual([
        'draft',
        'draft',
        'final',
        'draft',
        'final',
        'instruction',
        'payment',
        'payment',
        'print',
      ]);
      await expect(
        require('../migrations/20261215000001-payroll-events').down(db.sequelize.getQueryInterface()),
      ).rejects.toThrow(/Rollback/);
    } finally {
      await db.sequelize.close();
      await connection.query('DROP DATABASE ' + schema);
      await connection.end();
    }
  }, 20000);
});
