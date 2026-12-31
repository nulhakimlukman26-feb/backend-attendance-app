import { it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import withPayrollDb from './payroll-db.cjs';

const require = createRequire(import.meta.url);

it.skipIf(!process.env.SUA_TEST_PORT)('enrolls and matches a single photo across concurrent requests', async () => {
  await withPayrollDb(async ({ db, api, token, employeeId, companyId }) => {
    await db.PhotoAttendance.sync();
    await db.FaceEnrollment.sync();
    const status = (role) => api.get('/api/v1/attendance/face-enrollment/' + employeeId)
      .set('Authorization', 'Bearer ' + token(role));
    const reset = (role, id) => api.delete('/api/v1/attendance/face-enrollment/' + employeeId + '/' + id)
      .set('Authorization', 'Bearer ' + token(role));
    await db.AppSetting.update({ attendanceGeofencingEnabled: true }, { where: { companyId } });
    const post = (route, role = 'STAFF') => api.post('/api/v1/attendance/' + route)
      .set('Authorization', 'Bearer ' + token(role));
    const me = async (role = 'STAFF') => (await api.get('/api/v1/auth/me')
      .set('Authorization', 'Bearer ' + token(role)).expect(200)).body.data;
    const frame = Buffer.from('ffd8ff000000000000000000', 'hex');
    const newFrame = Buffer.concat([frame, Buffer.from('new')]);
    const enroll = (photo = frame, role = 'STAFF') => post('face-enrollment', role)
      .attach('photo', photo, 'photo.jpg');
    const submit = (type = 'CHECK_IN', photo = newFrame) => post('photo-checkin')
      .field('employeeId', employeeId).field('type', type).field('latitude', 0).field('longitude', 0)
      .attach('photo', photo, 'photo.jpg');
    const verifier = vi.spyOn(require('../src/utils/attendanceFaceVerification'), 'verifyAttendanceFace')
      .mockResolvedValue({ code: 'FACE_NOT_FOUND' });
    try {
      expect((await me()).faceEnrollmentRequired).toBe(true);
      expect((await me('ADMIN')).faceEnrollmentRequired).toBe(false);
      await status('STAFF').expect(403);
      await enroll(frame, 'ADMIN').expect(403);
      for (const type of ['CHECK_IN', 'CHECK_OUT']) {
        expect((await submit(type)).body.error.code).toBe('ENROLLMENT_REQUIRED');
      }
      await submit().field('enroll', 'true').expect(400);
      expect((await enroll()).body.error.code).toBe('FACE_NOT_FOUND');
      expect(verifier).toHaveBeenLastCalledWith(null, frame);
      expect(await db.FaceEnrollment.count()).toBe(0);

      const template = Buffer.alloc(512, 42);
      verifier.mockResolvedValue({ code: 'ENROLL', template });
      const results = await Promise.all([enroll(frame), enroll(frame)]);
      expect(results.map(r => r.status).sort()).toEqual([201, 409]);
      expect(results.find(r => r.status === 201).body.data).toEqual({ faceEnrollmentRequired: false });
      expect((await me()).faceEnrollmentRequired).toBe(false);
      expect(await db.FaceEnrollment.count()).toBe(1);
      expect(await db.PhotoAttendance.count()).toBe(0);
      expect(await db.AttendanceRecord.count()).toBe(0);
      expect((await enroll(newFrame)).body.error.code).toBe('ENROLLMENT_CHANGED');
      const saved = (await status('ADMIN')).body.data.enrollment;
      expect(Object.keys(saved).sort()).toEqual(['enrolledAt', 'id']);
      await db.Employee.update({ photo: 'changed profile' }, { where: { id: employeeId } });

      verifier.mockResolvedValue({ code: 'FACE_MISMATCH' });
      expect((await submit('CHECK_IN')).body.error.code).toBe('FACE_MISMATCH');
      expect(verifier).toHaveBeenLastCalledWith(template, newFrame);
      verifier.mockResolvedValue({ code: 'MATCH' });
      expect((await submit('CHECK_IN', frame)).body.error.code).toBe('PHOTO_REPLAY');
      const accepted = await submit('CHECK_IN', newFrame).expect(201);
      expect(accepted.body.data).toMatchObject({ integrated: true, checkin: { status: 'APPROVED', insideGeofence: null } });
      const savedCheckin = await db.PhotoAttendance.findByPk(accepted.body.data.checkin.id);
      expect(savedCheckin.status).toBe('APPROVED');
      expect((await db.AttendanceRecord.findOne({ where: { employeeId, date: savedCheckin.date } })).checkIn).toBe(savedCheckin.time);
      expect(accepted.body.data.checkin).not.toHaveProperty('selfieDigest');
      expect(accepted.body.data).not.toHaveProperty('enrolledNow');
      expect((await submit('CHECK_OUT', newFrame)).body.error.code).toBe('PHOTO_REPLAY');
      expect((await status('HR')).body.data.enrollment.id).toBe(saved.id);
      await reset('STAFF', saved.id).expect(403);
      await reset('HR', saved.id).expect(200);
      await reset('ADMIN', saved.id).expect(409);
      expect((await me()).faceEnrollmentRequired).toBe(true);
      expect((await submit('CHECK_OUT')).body.error.code).toBe('ENROLLMENT_REQUIRED');
      expect(await db.FaceEnrollment.count()).toBe(0);
      expect(await db.PhotoAttendance.count()).toBe(1);
    } finally {
      verifier.mockRestore();
    }
  });
}, 30000);
