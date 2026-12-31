import { it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import withPayrollDb from './payroll-db.cjs';

const require = createRequire(import.meta.url);
const migration = require('../migrations/20261229000002-liveness-challenges');
const digestMigration = require('../migrations/20261229000004-enrollment-replay');
const enrollmentMigration = require('../migrations/20261229000003-face-enrollments');

it.skipIf(!process.env.SUA_TEST_PORT)('enforces one-time photo challenges across concurrent requests', async () => {
  await withPayrollDb(async ({ db, api, token, employeeId, companyId }) => {
    const q = db.sequelize.getQueryInterface();
    await db.PhotoAttendance.sync();
    await q.removeColumn('photo_attendances', 'selfie_digest');
    await migration.up(q, db.Sequelize);
    await enrollmentMigration.up(q, db.Sequelize);
    await digestMigration.up(q, db.Sequelize);
    const status = (role) => api.get('/api/v1/attendance/face-enrollment/' + employeeId)
      .set('Authorization', 'Bearer ' + token(role));
    const reset = (role, id) => api.delete('/api/v1/attendance/face-enrollment/' + employeeId + '/' + id)
      .set('Authorization', 'Bearer ' + token(role));
    await db.AppSetting.update({ attendanceGeofencingEnabled: true }, { where: { companyId } });
    const post = (route, role = 'STAFF') => api.post('/api/v1/attendance/' + route)
      .set('Authorization', 'Bearer ' + token(role));
    const me = async (role = 'STAFF') => (await api.get('/api/v1/auth/me')
      .set('Authorization', 'Bearer ' + token(role)).expect(200)).body.data;
    const issue = async (type = 'ENROLL') => {
      const response = await post('liveness-challenge').send({ type }).expect(200);
      return response.body.data.challengeId;
    };
    const frame = Buffer.from('ffd8ff000000000000000000', 'hex');
    const newFrame = Buffer.concat([frame, Buffer.from('new')]);
    const attach = (req, id, photo) => req.field('challengeId', id)
      .attach('photo', photo, 'photo.jpg').attach('turns', frame, '1.jpg').attach('turns', frame, '2.jpg');
    const enroll = (id, role = 'STAFF') => attach(post('face-enrollment', role), id, frame);
    const submit = (id, type = 'CHECK_IN', photo = newFrame) => attach(post('photo-checkin')
      .field('employeeId', employeeId).field('type', type).field('latitude', 0).field('longitude', 0), id, photo);
    const verifier = vi.spyOn(require('../src/utils/attendanceFaceVerification'), 'verifyAttendanceFace')
      .mockResolvedValue({ code: 'LIVENESS_FAILED' });
    try {
      expect((await me()).faceEnrollmentRequired).toBe(true);
      expect((await me('ADMIN')).faceEnrollmentRequired).toBe(false);
      await status('STAFF').expect(403);
      await post('liveness-challenge', 'ADMIN').send({ type: 'ENROLL', employeeId }).expect(403);
      await post('liveness-challenge').send({ type: 'ENROLL', employeeId: 'OTHER' }).expect(403);
      const id = await issue();
      for (const type of ['CHECK_IN', 'CHECK_OUT']) {
        await post('liveness-challenge').send({ type }).expect(403);
        expect((await submit(id, type)).body.error.code).toBe('ENROLLMENT_REQUIRED');
      }
      await submit(id).field('enroll', 'true').expect(400);
      await enroll(id, 'ADMIN').expect(403);
      const expired = await issue();
      await db.LivenessChallenge.update({ expiresAt: new Date(Date.now() - 5000) }, { where: { id: expired } });
      expect((await enroll(expired)).body.error.code).toBe('LIVENESS_EXPIRED');
      expect(verifier).not.toHaveBeenCalled();
      const responses = await Promise.all([enroll(id), enroll(id)]);
      expect(responses.map(r => r.body.error.code).sort()).toEqual(['LIVENESS_EXPIRED', 'LIVENESS_FAILED']);
      expect(verifier).toHaveBeenCalledTimes(1);
      expect(await db.FaceEnrollment.count()).toBe(0);

      const template = Buffer.alloc(512, 42);
      verifier.mockResolvedValue({ code: 'ENROLL', template });
      const init = await Promise.all([issue(), issue()]);
      const results = await Promise.all(init.map(key => enroll(key)));
      expect(results.map(r => r.status).sort()).toEqual([201, 409]);
      expect(results.find(r => r.status === 201).body.data).toEqual({ faceEnrollmentRequired: false });
      expect((await me()).faceEnrollmentRequired).toBe(false);
      expect(await db.FaceEnrollment.count()).toBe(1);
      expect(await db.PhotoAttendance.count()).toBe(0);
      expect(await db.AttendanceRecord.count()).toBe(0);
      await post('liveness-challenge').send({ type: 'ENROLL' }).expect(409);
      const saved = (await status('ADMIN')).body.data.enrollment;
      expect(Object.keys(saved).sort()).toEqual(['enrolledAt', 'id']);
      await db.Employee.update({ photo: 'changed profile' }, { where: { id: employeeId } });

      verifier.mockResolvedValue({ code: 'FACE_MISMATCH' });
      const checkin = await issue('CHECK_IN');
      expect((await enroll(checkin)).body.error.code).toBe('LIVENESS_EXPIRED');
      expect((await submit(checkin, 'CHECK_OUT')).body.error.code).toBe('LIVENESS_EXPIRED');
      expect((await submit(checkin)).body.error.code).toBe('FACE_MISMATCH');
      expect(verifier).toHaveBeenLastCalledWith(template, newFrame, [frame, frame], expect.any(String));
      verifier.mockResolvedValue({ code: 'MATCH' });
      expect((await submit(await issue('CHECK_IN'), 'CHECK_IN', frame)).body.error.code).toBe('LIVENESS_REPLAY');
      const accepted = await submit(await issue('CHECK_IN')).expect(201);
      expect(accepted.body.data).toMatchObject({ integrated: true, checkin: { status: 'APPROVED', insideGeofence: null } });
      const savedCheckin = await db.PhotoAttendance.findByPk(accepted.body.data.checkin.id);
      expect(savedCheckin.status).toBe('APPROVED');
      expect((await db.AttendanceRecord.findOne({ where: { employeeId, date: savedCheckin.date } })).checkIn).toBe(savedCheckin.time);
      expect(accepted.body.data.checkin).not.toHaveProperty('selfieDigest');
      expect(accepted.body.data).not.toHaveProperty('enrolledNow');
      expect((await submit(await issue('CHECK_OUT'), 'CHECK_OUT')).body.error.code).toBe('LIVENESS_REPLAY');
      expect((await status('HR')).body.data.enrollment.id).toBe(saved.id);
      const stale = await issue('CHECK_OUT');
      await reset('STAFF', saved.id).expect(403);
      await reset('HR', saved.id).expect(200);
      await reset('ADMIN', saved.id).expect(409);
      expect((await me()).faceEnrollmentRequired).toBe(true);
      expect((await submit(stale, 'CHECK_OUT')).body.error.code).toBe('ENROLLMENT_REQUIRED');
      expect(await db.FaceEnrollment.count()).toBe(0);
      expect(await db.PhotoAttendance.count()).toBe(1);
      await issue();
      await digestMigration.down(q);
      await enrollmentMigration.down(q);
      await migration.down(q);
      expect((await q.describeTable('photo_attendances')).selfie_digest).toBeUndefined();
    } finally {
      verifier.mockRestore();
    }
  });
}, 30000);
