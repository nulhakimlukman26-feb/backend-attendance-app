const { chromium } = require('playwright'),
  request = require('supertest'),
  jwt = require('jsonwebtoken'),
  express = require('express'),
  assert = require('node:assert/strict');
const port = Number(process.env.SUA_TEST_PORT);
assert(Number.isInteger(port) && port > 30000 && port < 65536, 'Use a disposable local MySQL instance');
const schema = 'sua_web_' + require('crypto').randomBytes(6).toString('hex');
process.env.DATABASE_URL = 'mysql://root@127.0.0.1:' + port + '/' + schema;
Object.assign(process.env, { JWT_SECRET: 'fixture', PAYROLL_REVIEWERS: 'C:hr', PAYROLL_FINANCE: 'C:fin' });
const db = require(process.cwd() + '/src/models');
    if(db.sequelize.config.database!==schema || +db.sequelize.config.port!==port || db.sequelize.config.host!=="127.0.0.1")throw Error("Unisolated test database");
const app = express();
app.use(express.json(), require(process.cwd() + '/src/modules/payroll/payroll.routes'));
const base = 'http://127.0.0.1:34828/';
(async () => {
  const connection = await require('mysql2/promise').createConnection({
    host: '127.0.0.1',
    user: 'root',
    port,
  });
  await connection.query('CREATE DATABASE ' + schema);
  let browser;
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
    for (const [id, role] of [
      ['hr', 'HR'],
      ['fin', 'MANAGER'],
      ['staff', 'STAFF'],
    ]) {
      await db.User.create({
        id,
        username: id,
        passwordHash: 'fixture',
        activeCompanyId: 'C',
        role,
        employeeId: id === 'staff' ? 'A' : null,
      });
    }
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    let p;
    async function open(id, role, page) {
      p = await browser.newPage();
      p.setDefaultTimeout(4500);
      p.on('pageerror', (e) => console.error(e.message));
      const user = { id, username: id, role, activeCompanyId: 'C', displayName: 'Uji' };
      user.permissions=await require('../src/modules/access/policy').policy(user);
      const token = jwt.sign({ sub: id, role, companyId: 'C' }, 'fixture');
      await p.addInitScript(
        (user) => localStorage.setItem('attendance-auth', JSON.stringify({ token: 'browser-fixture', user })),
        user,
      );
      await p.route('**/*', async (route) => {
        const req = route.request(),
          url = new URL(req.url());
        if (url.origin + '/' !== base) return route.abort();
        if (!url.pathname.startsWith('/api/')) return route.continue();
        if (!url.pathname.startsWith('/api/v1/payroll/'))
          return route.fulfill({ json: { ok: true, data: { user } } });
        const path = url.pathname.slice('/api/v1/payroll'.length) + url.search;
        const r = request(app)
          [req.method().toLowerCase()](path)
          .set('Authorization', 'Bearer ' + token);
        if (req.postData()) r.send(req.postDataJSON());
        const res = await r;
        console.log(id, path, res.status, res.body.error?.message || '');
        return route.fulfill({ status: res.status, json: res.body });
      });
      await p.goto(base + '#' + page);
      await p.locator('input[type=month]').fill('2026-08');
    }
    try {
      await open('hr', 'HR', 'payroll');

      await p.getByText('Siapkan draf atau koreksi').click();
      await p.locator('input[type=file]').last().setInputFiles('../payroll-evidence/fixture.json');
      await p.getByPlaceholder('Alasan draf atau koreksi').fill('Uji');
      await p.getByText('Pratinjau perubahan').click();
      await p.getByText('Simpan draf').click();
      await p.getByText('Draf tersimpan').waitFor();
      await open('fin', 'MANAGER', 'payroll');
      p.on('dialog', (d) => d.accept());
      await p.getByText('Setujui dan terbitkan seluruh periode').click();
      await p.getByText('Belum dibayar', { exact: true }).waitFor();
      for (const amount of [40000, 60000]) {
        await p.getByText('Rincian', { exact: true }).click();
        const form = p.locator('form.sua-controls');
        await form.locator('select').selectOption('confirmed');
        for (const [field, value] of Object.entries({
          amount: String(amount),
          date: '2026-09-01',
          reference: 'AUG' + amount,
          method: 'Bank',
        }))
          await form.locator('[name=' + field + ']').fill(value);
        await p.getByText('Catat transaksi').click();
        await p.getByText(amount === 40000 ? 'Dibayar sebagian' : 'Lunas', { exact: true }).waitFor();
      }
      await open('staff', 'STAFF', 'employeePayslip');
      await p.getByText('Lunas', { exact: true }).waitFor();
      await p.getByText('Rincian', { exact: true }).click();
      const text = await p.locator('.sua-slip').innerText();
      assert(
        text.includes('Rp100.000') &&
          text.includes('Rp40.000') &&
          text.includes('Rp60.000') &&
          !text.includes('Contoh B'),
      );
      console.log('PASS: HR draft to Finance approval and two confirmations to staff self-service');
    } catch (e) {
      console.log((await p.locator('body').innerText()).slice(-550));
      throw e;
    }
  } finally {
    await browser?.close();
    await db.sequelize.close();
    await connection.query('DROP DATABASE ' + schema);
    await connection.end();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
