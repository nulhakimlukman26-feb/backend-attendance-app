import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const request = require('supertest');
const jwt = require('jsonwebtoken');
process.env.JWT_SECRET = 'leave-test-secret';
const app = require('../src/app')();
const db = require('../src/models');
beforeEach(()=>{
  vi.spyOn(db.User,'findOne').mockImplementation(async ({where})=>({...where, activeCompanyId:'co'}));
  vi.spyOn(db.RolePermission,'findByPk').mockResolvedValue(null);
});

const url = '/api/v1/leave';
const auth = role => ({ Authorization: 'Bearer ' + jwt.sign({ sub: 'u', role, companyId: 'co' }, process.env.JWT_SECRET) });
const data = { type: 'CUTI', startDate: '2026-12-20', endDate: '2026-12-21', reason: 'Keluarga' };

beforeEach(() => {
  vi.spyOn(db.User, 'findByPk').mockResolvedValue({ employeeId: 'E1' });
  vi.spyOn(db.Employee, 'findByPk').mockResolvedValue({ id: 'E1', companyId: 'co' });
  vi.spyOn(db.Employee, 'findOne').mockResolvedValue({ fullName: 'Ani' });
  vi.spyOn(db.LeaveRecord, 'create').mockImplementation(async row => row);
});
afterEach(() => vi.restoreAllMocks());

it.each(['CUTI', 'IZIN', 'SAKIT'])('uses linked identity and server status for %s', async type => {
  const response = await request(app).post(url).set(auth('STAFF'))
    .send({ ...data, type, employeeName: 'Other', status: 'APPROVED', totalDays: 99 }).expect(201);
  expect(response.body.data.leave).toMatchObject({
    employeeId: 'E1', employeeName: 'Ani', totalDays: 2, status: type === 'SAKIT' ? 'APPROVED' : 'PENDING',
  });
});

it('rejects spoofed employees, invalid dates and non-admin decisions', async () => {
  await request(app).post(url).set(auth('STAFF')).send({ ...data, employeeId: 'E2' }).expect(403);
  await request(app).post(url).set(auth('STAFF')).send({ ...data, endDate: '2026-12-19' }).expect(400);
  await request(app).patch(url + '/1').set(auth('STAFF')).send({ status: 'APPROVED' }).expect(403);
  expect(db.LeaveRecord.create).not.toHaveBeenCalled();
});

it('limits personal history to the linked employee', async () => {
  const list = vi.spyOn(db.LeaveRecord, 'findAll').mockResolvedValue([]);
  await request(app).get(url).set(auth('MANAGER')).expect(200);
  expect(list.mock.calls[0][0].where).toEqual({ companyId: 'co', employeeId: 'E1' });
});

it.each(['APPROVED', 'REJECTED'])('only processes pending requests once for %s', async status => {
  const update = vi.spyOn(db.LeaveRecord, 'update').mockResolvedValueOnce([1]).mockResolvedValueOnce([0]);
  vi.spyOn(db.LeaveRecord, 'findOne').mockResolvedValue({ status });
  const decide = () => request(app).patch(url + '/1').set(auth('ADMIN')).send({ status });
  await decide().expect(200);
  expect(update).toHaveBeenCalledWith({ status }, { where: { id: '1', companyId: 'co', status: 'PENDING' } });
  await decide().expect(409);
});
