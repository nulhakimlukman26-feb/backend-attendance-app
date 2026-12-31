// Serve a production web build and the real Express app on one ephemeral loopback port.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const withPayrollDb = require('./payroll-db.cjs');

withPayrollDb(async ({ db, companyId, employeeId, periodKey }) => {
  const app = express();
  const dist = path.resolve(__dirname, '../../attendance-app/dist');
  await db.sequelize.sync();
  await db.User.create({
    username: 'unlinked',
    displayName: 'Karyawan Uji',
    passwordHash: '-',
    activeCompanyId: companyId,
    role: 'STAFF',
  });
  await db.User.update({ passwordHash: await require('bcrypt').hash('synthetic-pass', 4) }, { where: {} });
  await db.Company.create({ id: 'SECOND', name: 'PT Kedua' });
  const period = await db.AttendancePeriod.create({
    companyId,
    key: periodKey,
    label: 'Desember 2026',
    periodStart: '2026-12-01',
    periodEnd: '2026-12-31',
  });
  await db.AttendanceRecord.create({
    companyId,
    periodId: period.id,
    employeeId,
    date: '2026-12-15',
    checkIn: '10:35',
    checkOut: '11:13',
  });
  app.use(express.static(dist));
  app.get(['/admin', '/staff'], (req, res) => res.sendFile(path.join(dist, 'index.html')));
  app.use(require('../src/app')());
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  await page.addInitScript(() => {
    window.cameraRequests = 0;
    navigator.mediaDevices.getUserMedia = () => {
      window.cameraRequests++;
      return new Promise(() => {});
    };
  });
  await page.clock.setFixedTime(new Date('2026-12-29T12:00:00+07:00'));
  page.setDefaultTimeout(6500);
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.stack);
  });
  page.on('console', (msg) => {
    if (msg.text().includes('Maximum update depth')) errors.push(msg.text());
  });
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().includes('/auth/') && r.url().includes('/api/'))
      errors.push(r.status() + ' ' + r.url());
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const login = async (name, target) => {
    await page.fill('#login-username', name);
    await page.fill('#login-password', 'synthetic-pass');
    await page.locator('form button[type=submit]').click();
    await page.waitForURL('**/' + target + '#*');
    await page.waitForSelector('.app-header');
  };
  const visit = async (name) => {
    await page.goto(origin + page.url().slice(origin.length).split('#')[0] + '#' + name);
    await page.waitForTimeout(220);
    console.log('CHECK', name, await page.locator('.header-title').textContent());
    assert(await page.locator('#root .page-container').innerText());
  };
  try {
    await page.goto(origin);
    await page.evaluate(() => localStorage.setItem('attendance-calc-employee-master', 'legacy'));
    await login('ADMIN', 'admin');
    for (const key of [
      'dashboard',
      'upload',
      'recap',
      'leave',
      'departments',
      'contractTypes',
      'pelanggaranPenalty',
      'pelanggaranReward',
      'financeOverview',
      'komponenPendapatan',
      'komponenPotongan',
      'tunjanganJabatan',
      'kpiMasters',
      'kpiConfig',
      'archive',
      'company',
      'regulations',
      'sop',
      'employees',
      'employeeEdit',
      'employeeDetail',
      'detail',
      'payroll',
      'thr',
      'companyRecap',
      'pelanggaranOverview',
      'kpiEvaluations',
      'performanceOverview',
      'userAccounts',
      'uploadHistory',
      'settings',
    ])
      await visit(key);
    await visit('employees');
    const review = page.getByText('Periksa data karyawan, akun dan kesiapan penggajian');
    await review.click();
    await page.getByText(/Periksa departemen WAREHOUSE/).waitFor();
    // The web client must refresh an expired access cookie without exposing the new token.
    await page.context().clearCookies({ name: 'accessToken' });
    await page.reload();
    await page.waitForSelector('.app-header');
    await page.getByRole('button', { name: 'Keluar dari akun' }).click();
    await page.waitForSelector('#login-username');
    await login('unlinked', 'staff');
    await page.goto(origin + '/staff#selfAttendance');
    await page.reload();
    await page.waitForSelector('.app-header');
    await page.waitForURL('**/staff#employeeDashboard');
    assert.equal(await page.locator('.face-enrollment, .attendance-camera').count(), 0);
    assert.equal(await page.getByText('Absensi Foto', { exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Keluar dari akun' }).click();
    await page.waitForSelector('#login-username');
    await login('worker', 'staff');
    await page.getByText('Dashboard Saya', { exact: true }).first().waitFor();
    const enrollment = page.getByRole('dialog', { name: 'Daftarkan wajah Anda' });
    assert.equal(await enrollment.count(), 0);
    assert.equal(await page.evaluate(() => window.cameraRequests), 0);
    await page.reload();
    await page.waitForSelector('.app-header');
    assert.equal(await enrollment.count(), 0);
    await page
      .getByText(/Perlu verifikasi/)
      .first()
      .waitFor();
    for (const key of [
      'employeeLeave',
      'employeePayslip',
      'employeeAttendanceHistory',
      'selfAttendance',
      'regulations',
    ])
      await visit(key);
    await visit('selfAttendance');
    const attendanceCamera = page.getByRole('button', { name: 'Buka Kamera · Masuk' });
    assert.equal(await enrollment.count(), 0);
    await attendanceCamera.click();
    await enrollment.waitFor();
    assert.equal(await page.evaluate(() => window.cameraRequests), 0);
    await enrollment.getByRole('button', { name: 'Nanti', exact: true }).click();
    await enrollment.waitFor({ state: 'detached' });
    assert(await page.locator('.app-header').isVisible());
    await attendanceCamera.click();
    await enrollment.waitFor();
    await page.keyboard.press('Escape');
    await enrollment.waitFor({ state: 'detached' });
    // Simulate a persisted reference saved in another tab.
    await db.FaceEnrollment.create({
      employeeId, companyId, enrolledBy: 'STAFF', sfaceTemplate: Buffer.alloc(512, 1),
    });
    await attendanceCamera.click();
    await page.locator('.attendance-camera').waitFor();
    assert.equal(await enrollment.count(), 0);
    await page.waitForFunction(() => window.cameraRequests === 1);
    await page.locator('.attendance-camera').getByRole('button', { name: 'Batal' }).click();
    await page.getByRole('button', { name: 'Keluar dari akun' }).click();
    await page.waitForSelector('#login-username');
    await login('worker', 'staff');
    assert.equal(await enrollment.count(), 0);
    assert.equal(await page.evaluate(() => window.cameraRequests), 0);
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), []);
    assert(!(await page.evaluate(() => document.cookie.includes('Token'))));
    assert.deepEqual(errors, []);
    console.log('Passed production browser smoke');
  } catch (e) {
    console.error(errors, page.url(), (await page.locator('body').innerText()).slice(-500));
    throw e;
  } finally {
    await browser.close();
    server.close();
  }
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
