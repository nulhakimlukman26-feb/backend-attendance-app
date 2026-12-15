// Run with local Vite on 34828 and a disposable MySQL instance on SUA_TEST_PORT.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const request = require('supertest');
const port = Number(process.env.SUA_TEST_PORT);
assert(Number.isInteger(port) && port > 30000 && port < 65536);
const schema = 'sua_browser_' + require('crypto').randomBytes(6).toString('hex');
Object.assign(process.env, {
  DATABASE_URL: 'mysql://root@127.0.0.1:' + port + '/' + schema,
  JWT_SECRET: 'access-fixture',
});
const db = require('../src/models');
assert.equal(db.sequelize.config.database, schema);
assert.equal(db.sequelize.config.host, '127.0.0.1');
assert.equal(+db.sequelize.config.port, port);
const app = require('../src/app')();
const origin = 'http://127.0.0.1:34828';
(async () => {
  const mysql = await require('mysql2/promise').createConnection({ host: '127.0.0.1', user: 'root', port });
  await mysql.query('CREATE DATABASE ' + schema);
  let browser;
  try {
    for (const model of [
      db.Company,
      db.Employee,
      db.User,
      db.Session,
      db.RolePermission,
      db.Department,
      db.EmployeePayrollComponent,
      db.PayrollComponent,
      db.AppSetting,
      db.AttendancePeriod,
    ])
      await model.sync();
    await db.Company.create({ id: 'C', name: 'Test' });
    await db.Department.create({ companyId: 'C', name: 'Marketing' });
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    async function open(role, target) {
      await db.User.create({
        id: role,
        username: role,
        passwordHash: await require('../src/utils/hash').hashPassword('fixture-only'),
        role,
        activeCompanyId: 'C',
      });
      const login = await request(app)
        .post('/api/v1/auth/login')
        .send({ username: role, password: 'fixture-only' })
        .expect(200);
      const { accessToken, user } = login.body.data;
      const page = await browser.newPage({ viewport: { width: 1317, height: 850 } });
      page.setDefaultTimeout(6500);
      page.on('pageerror', (err) => console.log('PAGE ERROR', err.message));
      await page.addInitScript(
        ({ accessToken, user }) =>
          localStorage.setItem('attendance-auth', JSON.stringify({ token: accessToken, user })),
        { accessToken, user },
      );
      await page.route('**/*', async (route) => {
        const req = route.request(),
          url = new URL(req.url());
        if (url.origin !== origin) return route.abort();
        if (!url.pathname.startsWith('/api/')) return route.continue();
        const r = request(app)
          [req.method().toLowerCase()](url.pathname + url.search)
          .set('Authorization', req.headers().authorization || '');
        if (req.postData()) r.send(req.postDataJSON());
        const res = await r;
        return route.fulfill({ status: res.status, json: res.body });
      });
      await page.goto(origin + '/#' + target);
      return page;
    }
    const root = await open('SUPER_ADMIN', 'rolePermissions');
    await root.getByRole('button', { name: 'HR', exact: true }).click();
    const check = (action) => root.getByRole('checkbox', { name: 'Departemen · ' + action, exact: true });
    await check('Tambah').check();
    assert(await check('Lihat').isChecked());
    await check('Lihat').uncheck();
    assert(!(await check('Tambah').isChecked()));
    await check('Lihat').check();
    const save = async () => {
      await root.getByRole('button', { name: 'Simpan hak akses' }).click();
      await root.getByText('Hak akses HR tersimpan.').waitFor();
    };
    await save();
    const hr = await open('HR', 'departments');
    await hr.getByText('Marketing', { exact: true }).first().waitFor();
    assert.equal(await hr.getByText('Tambah Departemen', { exact: true }).count(), 0);
    assert.equal(await hr.getByText('Edit', { exact: true }).count(), 0);
    await hr.goto(origin + '/#rolePermissions');
    await hr.waitForFunction(() => location.hash !== '#rolePermissions');
    assert.equal(await hr.locator('.permissions-page').count(), 0);
    await check('Tambah').check();
    await save();
    await hr.goto(origin + '/#departments');
    await hr.reload();
    await hr.getByText('Tambah Departemen', { exact: true }).waitFor();
    await root.reload();
    await root.getByRole('button', { name: 'HR', exact: true }).click();
    assert(await check('Tambah').isChecked());
    await check('Tambah').uncheck();
    await save();
    await hr.bringToFront();
    await hr.evaluate(() => window.dispatchEvent(new Event('focus')));
    await hr.waitForFunction(
      () =>
        !JSON.parse(localStorage.getItem('attendance-auth')).user.permissions.departments.includes('create'),
    );
    await hr.getByText('Marketing', { exact: true }).first().waitFor();
    assert.equal(await hr.getByText('Tambah Departemen', { exact: true }).count(), 0);
    await root.setViewportSize({ width: 390, height: 844 });
    assert(await root.evaluate(() => document.documentElement.scrollWidth <= 390));
    console.log(
      'PASS Super Admin, HR view-only, blocked direct link, grant, reload, live revocation and mobile',
    );
  } finally {
    await browser?.close();
    await db.sequelize.close();
    await mysql.query('DROP DATABASE ' + schema);
    await mysql.end();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
