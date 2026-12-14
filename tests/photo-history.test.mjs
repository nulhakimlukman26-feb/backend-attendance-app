import { afterEach, describe, expect, it, vi } from 'vitest';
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
const routes = createApp();
const photo = {
  id: 'PHOTO-2', companyId: 'FIXTURE', employeeId: 'EMP-2',
  date: '2026-12-02', time: '00:15', type: 'CHECK_IN', status: 'APPROVED',
  photoUrl: 'r2://fixture-bucket/attendance-photos/FIXTURE/2026-12-02/EMP-2-CHECK_IN-1.png',
};

const asUser = (role) => ({
  Authorization: `Bearer ${jwt.sign({ sub: 'test-user', role, companyId: 'FIXTURE' }, testSecret)}`,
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
