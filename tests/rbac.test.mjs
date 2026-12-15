import { it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { valid, defaults, features } = require('../src/modules/access/policy');
it('validates permission names, action scope, read dependencies and defaults', () => {
  expect(features.length).toBeGreaterThan(25);
  expect(valid(defaults('SUPER_ADMIN'))).toBe(true);
  expect(defaults('STAFF').userAccounts).toBeUndefined();
  expect(defaults('UNKNOWN')).toEqual({});
  for (const map of [
    { foo: ['view'] },
    { employees: ['delete'] },
    { employees: ['view', 'approve'] },
    { rolePermissions: ['view'] },
    { payroll: ['view', 'view'] },
    null,
  ])
    expect(valid(map)).toBe(false);
});
it.skipIf(!process.env.SUA_TEST_PORT)(
  'persists per-feature permissions, enforces them on existing sessions and protects privileged accounts',
  async () => {
    const port = Number(process.env.SUA_TEST_PORT);
    expect(port).toBeGreaterThan(30000);
    const schema = 'sua_access_' + require('crypto').randomBytes(6).toString('hex');
    const connection = await require('mysql2/promise').createConnection({
      host: '127.0.0.1',
      user: 'root',
      port,
    });
    await connection.query('CREATE DATABASE ' + schema);
    Object.assign(process.env, {
      DATABASE_URL: 'mysql://root@127.0.0.1:' + port + '/' + schema,
      JWT_SECRET: 'fixture-access',
      PAYROLL_FINANCE: '',
      PAYROLL_REVIEWERS: '',
    });
    const db = require('../src/models');
    if (
      db.sequelize.config.database !== schema ||
      +db.sequelize.config.port !== port ||
      db.sequelize.config.host !== '127.0.0.1'
    )
      throw Error('Unisolated test database');
    const request = require('supertest'),
      jwt = require('jsonwebtoken');
    const app = require('../src/app')();
    try {
      for (const model of [db.Company, db.Employee, db.User, db.Session, db.Department]) await model.sync();
      const q = db.sequelize.getQueryInterface();
      await q.changeColumn('users', 'role', {
        type: db.Sequelize.ENUM('ADMIN', 'HR', 'MANAGER', 'STAFF'),
        defaultValue: 'STAFF',
      });
      const migration = require('../migrations/20261215000002-role-permissions');
      await migration.up(q, db.Sequelize);
      await db.Company.create({ id: 'C', name: 'Contoh' });
      const tokens = {};
      for (const [id, role] of [
        ['sa', 'ADMIN'],
        ['admin', 'ADMIN'],
        ['hr', 'HR'],
        ['staff', 'STAFF'],
      ]) {
        await db.User.create({ id, username: id, role, passwordHash: 'fixture', activeCompanyId: 'C' });
        tokens[id] = jwt.sign({ sub: id, role, companyId: 'C' }, 'fixture-access');
      }
      const send = (id, method, path, data) =>
        request(app)
          [method]('/api/v1/' + path)
          .set('Authorization', 'Bearer ' + tokens[id])
          .send(data);
      const bootstrap = require('../scripts/bootstrap-super-admin');
      await bootstrap('sa');
      await send('sa', 'get', 'auth/me').expect(401);
      tokens.sa = jwt.sign({ sub: 'sa', role: 'SUPER_ADMIN', companyId: 'C' }, 'fixture-access');
      await expect(bootstrap('admin')).rejects.toThrow(/already exists/);
      const me = await send('sa', 'get', 'auth/me').expect(200);
      expect(me.body.data.user.permissions.payroll).toContain('pay');
      await send('sa', 'get', 'role-permissions').expect(200);
      await send('admin', 'get', 'role-permissions').expect(403);
      await send('admin', 'post', 'auth/register', { role: 'SUPER_ADMIN' }).expect(403);
      await send('admin', 'patch', 'users/admin', { role: 'SUPER_ADMIN' }).expect(403);
      await send('admin', 'post', 'users/sa/reset-password', { newPassword: 'denied' }).expect(403);
      await send('admin', 'delete', 'users/sa').expect(403);
      await send('sa', 'patch', 'users/sa', { role: 'STAFF' }).expect(403);
      await send('sa', 'put', 'role-permissions/SUPER_ADMIN', { revision: 0, permissions: {} }).expect(422);
      await send('sa', 'put', 'role-permissions/HR', {
        revision: 0,
        permissions: { departments: ['create'] },
      }).expect(422);
      await send('hr', 'get', 'departments').expect(403);
      const put = (role, revision, permissions) =>
        send('sa', 'put', 'role-permissions/' + role, { revision, permissions });
      await put('HR', 0, { departments: ['view', 'create'] }).expect(200);
      await put('HR', 0, {}).expect(409);
      await send('hr', 'get', 'departments').expect(200);
      await send('hr', 'post', 'departments', { name: 'Ops' }).expect(201);
      const department = await db.Department.findOne();
      await send('hr', 'patch', 'departments/' + department.id, { name: 'Ops2' }).expect(403);
      await send('hr', 'delete', 'departments/' + department.id).expect(403);
      await put('HR', 1, { departments: ['view', 'update', 'delete'], payroll: ['view'] }).expect(200);
      await send('hr', 'post', 'departments', { name: 'Denied' }).expect(403);
      await send('hr', 'patch', 'departments/' + department.id, { name: 'Ops2' }).expect(200);
      await send('hr', 'delete', 'departments/' + department.id).expect(200);
      await send('hr', 'post', 'payroll/approve', { periodKey: '2026-07' }).expect(403);
      await put('ADMIN', 0, {}).expect(200);
      await send('admin', 'get', 'users').expect(403);
      await send('sa', 'get', 'departments').expect(200);
      await put('HR', 2, {}).expect(200);
      await send('hr', 'get', 'departments').expect(403);
      await expect(migration.down(q, db.Sequelize)).rejects.toThrow(/Reconcile/);
    } finally {
      await db.sequelize.close();
      await connection.query('DROP DATABASE ' + schema);
      await connection.end();
    }
  },
  20000,
);
