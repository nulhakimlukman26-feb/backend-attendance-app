// Run with the web dev server on 34828 and a disposable MySQL server (see payroll-db.cjs).
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const withPayrollDb = require('./payroll-db.cjs');
withPayrollDb(async ({ api, token, periodKey, companyId, employeeId, db }) => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1317, height: 900 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  let role = 'ADMIN';
  const user = { role: 'ADMIN', username: 'demo', activeCompanyId: companyId };
  await db.Employee.update(
    { employmentStatus: 'Active', baseSalary: 6000000, dailySalary: 0 },
    { where: { id: employeeId } },
  );
  await db.AppSetting.update({ payrollPolicy: { bonusStatuses: ['TETAP'] } }, { where: { companyId } });
  const period = await db.AttendancePeriod.create({
    companyId,
    key: periodKey,
    periodStart: '2026-12-01',
    periodEnd: '2026-12-31',
  });
  await db.AttendanceRecord.bulkCreate(
    [1, 2, 3].map((n) => ({
      date: '2026-12-0' + n,
      companyId,
      employeeId,
      periodId: period.id,
      checkIn: n === 1 ? '10:35' : '09:00',
      checkOut: n === 1 ? '21:36' : '18:00',
    })),
  );
  const employee = { ...(await db.Employee.findByPk(employeeId)).toJSON(), employeeId };
  await page.addInitScript(
    ({ user, employee }) => {
      window.testUser = user;
      window.testEmployee = employee;
      window.print = () => (window.printCount = (window.printCount || 0) + 1);
    },
    { user, employee },
  );
  await page.route('**/api/v1/**', async (route) => {
    const r = route.request(),
      url = new URL(r.url());
    if (!/^\/api\/v1\/(payroll\/|employees$|settings$)/.test(url.pathname))
      return route.fulfill({ json: { ok: true, data: {} } });
    let req = api[r.method().toLowerCase()](url.pathname + url.search).set(
      'Authorization',
      'Bearer ' + token(role),
    );
    if (r.postData()) req = req.send(r.postDataJSON());
    const resp = await req;
    if (resp.status >= 400) console.error(resp.body.error);
    return route.fulfill({ status: resp.status, json: resp.body });
  });
  // Mount the real page components with a synthetic uploaded attendance dataset.
  await page.route('**/src/main.jsx*', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `import React from '/node_modules/.vite/deps/react.js';
    import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js';
    import {setSessionUser} from '/src/core/api.js';
    import {saveEmployees} from '/src/core/employeeStore.js';
    window.setTestUser=setSessionUser;
    setSessionUser(window.testUser);
    saveEmployees([window.testEmployee]);
    import Payroll from '/src/pages/Payroll.jsx';
    import Archive from '/src/pages/Archive.jsx';
    import Employee from '/src/pages/EmployeePayslip.jsx';
    import {generateSummary} from '/src/core/summaryGen.js';
    import {loadSettings} from '/src/core/settings.js';
    import '/src/styles/index.css';import '/src/styles/components.css';import '/src/styles/responsive.css';import '/src/styles/payroll.css';
    const dates=['2026-12-01','2026-12-02','2026-12-03'];
    const parsedData={dates,period:{start:dates[0],end:'2026-12-31'},employees:[{employeeId:'SUA-TEST',name:'Karyawan Uji',records:dates.map((date,i)=>({date,checkIn:i===0?'10:35':'09:00',checkOut:i===0?'21:36':'18:00'}))}]};
    const appState={activePeriodFilter:{type:'MONTH',key:'2026-12'},activePeriodKey:'2026-12',parsedData,summary:generateSummary(parsedData,loadSettings())};
    const root=ReactDOM.createRoot(document.getElementById('root'));
    window.view=name=>root.render(React.createElement(({Payroll,Archive,Employee})[name],{appState:{...appState,activeArchiveTab:'slips'},showDocuments:false}));
    view('Payroll');`,
    }),
  );
  const button = (name) => page.getByRole('button', { name, exact: true });
  const click = (name) => button(name).click();
  const area = page.locator('#printable-payslip-area');
  try {
    await page.goto('http://127.0.0.1:34828/');
    await click('Terapkan');
    await page.getByText(/Diubah oleh ADMIN/).waitFor();
    await click('Lihat Slip');
    assert.match(await area.innerText(), /95 menit.*30 menit/);
    assert.match(await area.innerText(), /0 pesanan × Rp60/);
    assert.equal(await button('Cetak / Export PDF').count(), 0);
    await click('Edit Penyesuaian');
    await page.getByPlaceholder('Catatan untuk karyawan').fill('Uji simpan');
    await click('Simpan Penyesuaian ke Slip');
    await click('Finalisasi & Arsipkan');
    await page.locator('[data-cd=ok]').click();
    await button('Cetak / Export PDF').waitFor();
    assert.equal(await button('Edit').count(), 0);
    assert.doesNotMatch(await area.innerText(), /Lunas|NaN/);
    await click('Cetak / Export PDF');
    await page.getByPlaceholder('Nama bank').fill('BCA');
    await page.locator('input[type=date]').last().fill('2026-12-02');
    await click('Konfirmasi Pembayaran');
    await page.locator('[data-cd=ok]').click();
    await page.getByText('Lunas', { exact: true }).waitFor();
    await page.emulateMedia({ media: 'print' });
    assert.equal(await area.locator('button:visible').count(), 0);
    await page.pdf({ path: '/tmp/sua18-slip.pdf', preferCSSPageSize: true, printBackground: true });
    await page.emulateMedia({ media: 'screen' });
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await area.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
    await page.screenshot({ path: '/tmp/sua18-mobile.png' });
    await click('Tutup');
    await page.reload();
    await click('Lihat Slip');
    await page.getByText('Lunas', { exact: true }).waitFor();
    await click('Tutup');
    role = 'STAFF';
    await page.evaluate(
      ({ user }) => {
        window.setTestUser(user);
        view('Employee');
      },
      { user: { ...user, role: 'STAFF', employeeId } },
    );
    await click('Lihat Slip');
    await page.getByText('Lunas', { exact: true }).waitFor();
    assert.match(await area.innerText(), /Uji simpan/);
    assert.equal(await button('Edit Penyesuaian').count(), 0);
    await click('Tutup');
    role = 'ADMIN';
    await page.evaluate(
      ({ user }) => {
        window.setTestUser(user);
        view('Archive');
      },
      { user },
    );
    await click('Cetak ulang');
    await page.waitForFunction(() => window.printCount === 1);
    assert.match(await area.innerText(), /Uji simpan/);
    await click('Tutup');
    page.once('dialog', (dialog) => dialog.accept('Uji pembatalan'));
    await click('Batalkan arsip');
    await button('Batalkan arsip').waitFor({ state: 'detached' });
    await db.PayslipArchive.create({
      id: 'OLD',
      periodKey,
      companyId,
      employeeId,
      fullName: 'Karyawan Uji',
      archivedAt: new Date(),
      payload: { takeHomePay: 'Rp180.400' },
    });
    await page.evaluate(() => view('Payroll'));
    await click('Arsip Slip Gaji (1)');
    await click('Lihat');
    assert.match(await area.innerText(), /Rp180.400/);
    assert.doesNotMatch(await area.innerText(), /NaN|Lunas/);
    assert.deepEqual(errors, []);
    console.log('Payroll browser flow passed');
  } catch (e) {
    console.error((await page.locator('body').innerText()).slice(-1900));
    throw e;
  } finally {
    await browser.close();
  }
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
