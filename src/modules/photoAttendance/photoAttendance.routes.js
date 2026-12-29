const express = require('express');
const rateLimit = require('express-rate-limit');
const ctrl = require('./photoAttendance.controller');
const { authenticate, authorize } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const photoUpload = require('../../middleware/photoUpload');

const router = express.Router();

const attendanceLimiter = (max) => rateLimit({
  keyGenerator: (req) => String(req.user.sub),
  windowMs: 60 * 60 * 1000,
  max,
  message: { ok: false, error: { code: 'RATE_LIMIT', message: 'Batas absensi foto tercapai, coba lagi nanti' } },
  standardHeaders: true,
  legacyHeaders: false,
});

router.get('/face-enrollment/:employeeId', authenticate, authorize('ADMIN', 'HR'), ctrl.enrollmentStatus);
router.delete('/face-enrollment/:employeeId/:id', authenticate, authorize('ADMIN', 'HR'), ctrl.resetEnrollment);
router.post('/liveness-challenge', authenticate, attendanceLimiter(60), validate(ctrl.challengeSchema), ctrl.challenge);
const captureUpload = photoUpload.fields([
  { name: 'photo', maxCount: 1 },
  { name: 'turns', maxCount: 2 },
]);
router.post('/face-enrollment', authenticate, attendanceLimiter(15), captureUpload, ctrl.enroll);
router.post('/photo-checkin', authenticate, attendanceLimiter(30), captureUpload, ctrl.checkin);
// Photo attendance list (STAFF sees own only).
router.get('/photo-checkins', authenticate, ctrl.list);
router.get('/photo-checkins/:id', authenticate, ctrl.getOne);
// Admin/HR can change a photo submission between approved and rejected states.
router.post('/photo-checkins/bulk-verify', authenticate, authorize('ADMIN', 'HR'), validate(ctrl.bulkVerifySchema), ctrl.bulkVerify);
router.post('/photo-checkins/:id/verify', authenticate, authorize('ADMIN', 'HR'), validate(ctrl.verifySchema), ctrl.verify);
router.delete('/photo-checkins/:id', authenticate, authorize('ADMIN', 'HR'), ctrl.remove);

module.exports = router;
