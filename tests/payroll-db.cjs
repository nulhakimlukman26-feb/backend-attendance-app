// This helper always creates a disposable schema and sets DATABASE_URL before Sequelize is imported.
const mysql = require('mysql2/promise');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
module.exports = async function withPayrollDb(run) {
  const port = Number(process.env.SUA_TEST_PORT);
  assert(port >= 30000 && port < 65536);
  const name = 'sua_test_' + randomUUID().replaceAll('-', '');
  const admin = await mysql.createConnection({ host: '127.0.0.1', port, user: 'root', password: '' });
  const [[server]] = await admin.query('select @@port as port, @@datadir as dir');
  assert.equal(+server.port, port);
  assert.match(server.dir, /^\/(private\/)?tmp\//);
  await admin.query('CREATE DATABASE ' + name);
  let db;
  try {
    process.env.DATABASE_URL = 'mysql://root@127.0.0.1:' + port + '/' + name;
    process.env.JWT_SECRET = randomUUID();
    db = require('../src/models');
    assert.equal(db.sequelize.config.host, '127.0.0.1');
    assert.equal(+db.sequelize.config.port, port);
    assert.equal(db.sequelize.config.database, name);
    for (const model of [
      'Company',
      'AppSetting',
      'Employee',
      'EmployeePayrollComponent',
      'User',
      'PayrollSnapshot',
      'PayslipArchive',
      'AttendancePeriod',
      'AttendanceRecord',
    ])
      await db[model].sync();
    const q = db.sequelize.getQueryInterface();
    for (const field of ['payroll_policy', 'bonus_per_order', 'reward_medal_bonus'])
      await q.removeColumn('app_settings', field);
    await q.removeColumn('employees', 'probation_pkwtt');
    await require('../migrations/20261218000001-payslip-controls').up(q, db.Sequelize);
    const companyId = 'DEMO',
      employeeId = 'SUA-TEST',
      periodKey = '2026-12';
    await db.Company.create({ id: companyId, name: 'Simulasi' });
    await db.AppSetting.create({ companyId, companyName: 'Simulasi', bonusPerOrder: 60 });
    await db.Employee.create({
      id: employeeId,
      companyId,
      fullName: 'Karyawan Uji',
      baseSalary: 0,
      dailySalary: 85000,
      joinDate: '2023-10-23',
    });
    await db.User.create({
      id: 'STAFF',
      username: 'worker',
      passwordHash: '-',
      employeeId,
      activeCompanyId: companyId,
    });
    const api = require('supertest')(require('../src/app')());
    const token = (role) =>
      require('jsonwebtoken').sign({ role, sub: role, companyId }, process.env.JWT_SECRET);
    const call = (verb, path, role = 'ADMIN') =>
      api[verb]('/api/v1/payroll/' + path).set('Authorization', 'Bearer ' + token(role));
    await run({ db, api, call, token, employeeId, companyId, periodKey });
  } finally {
    if (db) await db.sequelize.close();
    await admin.query('DROP DATABASE ' + name);
    await admin.end();
  }
};
