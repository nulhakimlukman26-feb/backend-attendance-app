import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Op } = require('sequelize');
const request = require('supertest');
const jwt = require('jsonwebtoken');

const testSecret = 'synthetic-photo-test-signing-secret';
process.env.JWT_SECRET = testSecret;
process.env.R2_ACCOUNT_ID = '';
process.env.R2_ACCESS_KEY_ID = '';
process.env.R2_SECRET_ACCESS_KEY = '';
process.env.R2_BUCKET = 'fixture-bucket';

const createApp = require('../src/app');
const db = require('../src/models');
const faceVerification = require('../src/utils/attendanceFaceVerification');
const routes = createApp();
const photo = {
  id: 'PHOTO-2', companyId: 'FIXTURE', employeeId: 'EMP-2',
  date: '2026-12-02', time: '00:15', type: 'CHECK_IN', status: 'APPROVED',
  photoUrl: 'r2://fixture-bucket/attendance-photos/FIXTURE/2026-12-02/EMP-2-CHECK_IN-1.png',
};

beforeEach(() => { vi.spyOn(db.Session, 'findOne').mockImplementation(async ({where}) => ({
  User: { id: 'test-user', role: where.id, activeCompanyId: 'FIXTURE', employeeId: 'EMP-2' }
})); });
const asUser = (role) => ({
  Authorization: `Bearer ${jwt.sign({ sub: 'test-user', sid:role, role, companyId: 'FIXTURE' }, testSecret)}`,
});
const row = (overrides = {}) => ({ ...photo, ...overrides, toJSON: () => ({ ...photo, ...overrides }) });

afterEach(() => vi.restoreAllMocks());

describe('photo attendance history', () => {
  it.each([
    'dateFrom=2026-12-03&dateTo=2026-12-02',
    'dateFrom=2026-02-29',
    'dateTo[]=2026-12-02',
  ])('rejects an invalid range before querying records (%s)', async (query) => {
    const find = vi.spyOn(db.PhotoAttendance, 'findAndCountAll');
    const response = await request(routes).get(`/api/v1/attendance/photo-checkins?${query}`).set(asUser('STAFF'));
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(find).not.toHaveBeenCalled();
  });

  it('uses the stored WIB date for single-day and status filters and preserves status when a photo is absent', async () => {
    vi.spyOn(db.User, 'findByPk').mockResolvedValue({ employeeId: 'EMP-2' });
    const find = vi.spyOn(db.PhotoAttendance, 'findAndCountAll').mockResolvedValue({
      count: 1, rows: [row({ photoUrl: null, createdAt: '2026-12-01T17:15:00.000Z' })],
    });
    const response = await request(routes)
      .get('/api/v1/attendance/photo-checkins?dateFrom=2026-12-02&dateTo=2026-12-02&status=APPROVED')
      .set(asUser('STAFF'));
    expect(response.status).toBe(200);
    expect(find.mock.calls[0][0].where).toMatchObject({
      companyId: 'FIXTURE', employeeId: 'EMP-2', status: 'APPROVED',
      date: { [Op.gte]: '2026-12-02', [Op.lte]: '2026-12-02' },
    });
    expect(response.body.data.checkins[0]).toMatchObject({ photoUrl: null, status: 'APPROVED', time: '00:15' });
  });

  it.each(['STAFF', 'MANAGER'])('denies another employee’s photo to %s before signing', async (role) => {
    vi.spyOn(db.User, 'findByPk').mockResolvedValue({ employeeId: 'EMP-1' });
    vi.spyOn(db.PhotoAttendance, 'findOne').mockResolvedValue(row());
    const response = await request(routes).get('/api/v1/attendance/photo-checkins/PHOTO-2').set(asUser(role));
    expect(response.status).toBe(403);
    expect(response.body.data).toBeUndefined();
  });

  it('rejects a private key that points at a different employee', async () => {
    vi.spyOn(db.User, 'findByPk').mockResolvedValue({ employeeId: 'EMP-2' });
    vi.spyOn(db.PhotoAttendance, 'findOne').mockResolvedValue(row({
      photoUrl: photo.photoUrl.replace('EMP-2', 'EMP-1'),
    }));
    const response = await request(routes).get('/api/v1/attendance/photo-checkins/PHOTO-2').set(asUser('STAFF'));
    expect(response.status).toBe(200);
    expect(response.body.data.checkin).toMatchObject({ photoUrl: null, time: '00:15' });
  });
});

describe('photo attendance face verification', () => {
  const selfie = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0ioAAAAASUVORK5CYII=', 'base64');
  const employee = { id: 'EMP-2', companyId: 'FIXTURE', fullName: 'Test Employee', photo: 'saved employee profile' };

  function submit(type, role = 'STAFF') {
    return request(routes).post('/api/v1/attendance/photo-checkin').set(asUser(role))
      .field('employeeId', employee.id).field('type', type).field('date', new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Jakarta'}))
      .field('latitude', 0).field('longitude', 0).attach('photo', selfie, 'selfie.png');
  }

  function stubSubmission() {
    vi.spyOn(db.User, 'findByPk').mockResolvedValue({ employeeId: employee.id });
    const employeeLookup = vi.spyOn(db.Employee, 'findByPk').mockResolvedValue(employee);
    const submissions = vi.spyOn(db.PhotoAttendance, 'findOne').mockResolvedValue(null);
    vi.spyOn(db.AppSetting, 'findOne').mockResolvedValue({ attendanceGeofencingEnabled: false });
    return { employeeLookup, submissions };
  }

  it.each([
    ['CHECK_IN', 'FACE_MISMATCH', 422],
    ['CHECK_OUT', 'PROFILE_PHOTO_REQUIRED', 422],
    ['CHECK_OUT', 'FACE_VERIFICATION_UNAVAILABLE', 503],
  ])('leaves attendance untouched when %s returns %s', async (type, result, status) => {
    stubSubmission();
    const verify = vi.spyOn(faceVerification, 'verifyAttendanceFace').mockResolvedValue(result);
    const transaction = vi.spyOn(db.sequelize, 'transaction');
    const response = await submit(type);
    expect(response.status).toBe(status);
    expect(response.body.error.code).toBe(result);
    expect(verify).toHaveBeenCalledWith(employee.photo, selfie);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('requires a manager to submit for their linked employee', async () => {
    vi.spyOn(db.User, 'findByPk').mockResolvedValue({ employeeId: 'EMP-1' });
    const verify = vi.spyOn(faceVerification, 'verifyAttendanceFace');
    const response = await submit('CHECK_IN', 'MANAGER');
    expect(response.status).toBe(403);
    expect(verify).not.toHaveBeenCalled();
  });

  it('asks for a retry if the profile changes during verification', async () => {
    const { employeeLookup } = stubSubmission();
    employeeLookup.mockResolvedValueOnce(employee).mockResolvedValueOnce({ ...employee, photo: 'new photo' });
    vi.spyOn(faceVerification, 'verifyAttendanceFace').mockResolvedValue('MATCH');
    vi.spyOn(db.sequelize, 'transaction').mockImplementation(callback => callback({ LOCK: { UPDATE: 'UPDATE' } }));
    const create = vi.spyOn(db.PhotoAttendance, 'create');
    const response = await submit('CHECK_OUT');
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('PROFILE_CHANGED');
    expect(create).not.toHaveBeenCalled();
  });

  it('holds a face match outside the radius without integrating it', async () => {
    stubSubmission();
    db.AppSetting.findOne.mockResolvedValue({attendanceGeofencingEnabled:true, officeLatitude:-6,officeLongitude:106,attendanceRadius:50});
    vi.spyOn(faceVerification,'verifyAttendanceFace').mockResolvedValue('MATCH');
    vi.spyOn(db.sequelize,'transaction').mockImplementation(callback => callback({LOCK:{UPDATE:'UPDATE'}}));
    vi.spyOn(db.PhotoAttendance,'create').mockImplementation(async values=>row(values));
    const integrate = vi.spyOn(db.AttendancePeriod,'findOrCreate');
    const response = await submit('CHECK_IN');
    expect(response.body.data).toMatchObject({integrated:false,checkin:{status:'PENDING', verifiedAt:null}});
    expect(integrate).not.toHaveBeenCalled();
  });

  it.each([['CHECK_IN', 'checkIn'], ['CHECK_OUT', 'checkOut']])('records a verified %s', async (type, field) => {
    const { submissions } = stubSubmission();
    const verify = vi.spyOn(faceVerification, 'verifyAttendanceFace').mockResolvedValue('MATCH');
    const transaction = { LOCK: { UPDATE: 'UPDATE' } };
    vi.spyOn(db.sequelize, 'transaction').mockImplementation(callback => callback(transaction));
    const create = vi.spyOn(db.PhotoAttendance, 'create').mockImplementation(async values => row(values));
    vi.spyOn(db.AttendancePeriod, 'findOrCreate').mockResolvedValue([{ id: 'period' }, false]);
    const attendance = { save: vi.fn() };
    vi.spyOn(db.AttendanceRecord, 'findOne').mockResolvedValue(attendance);

    const response = await submit(type);
    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({ integrated: true, checkin: { type, status: 'APPROVED' } });
    expect(verify).toHaveBeenCalledWith(employee.photo, selfie);
    expect(submissions).toHaveBeenLastCalledWith(expect.objectContaining({ transaction }));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ employeeId: employee.id, status: 'APPROVED', type }), { transaction });
    expect(attendance[field]).toMatch(/^\d{2}:\d{2}$/);
    expect(attendance.save).toHaveBeenCalledWith({ transaction });
  });
});
