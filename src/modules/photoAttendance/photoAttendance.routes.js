const express = require('express');
const rateLimit = require('express-rate-limit');
const ctrl = require('./photoAttendance.controller');
const { authenticate, permit } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const photoUpload = require('../../middleware/photoUpload');

const router = express.Router();

const checkinLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  message: { ok: false, error: { code: 'RATE_LIMIT', message: 'Batas absensi foto tercapai, coba lagi nanti' } },
  standardHeaders: true,
  legacyHeaders: false,
});

// Verify the selfie against the employee profile before recording selfie + GPS.
router.post('/photo-checkin', authenticate, permit('photoHistory', 'create', 'selfAttendance'), checkinLimiter, photoUpload.single('photo'), ctrl.checkin);
// Photo attendance list (STAFF sees own only).
router.get('/photo-checkins', authenticate, permit('photoHistory', 'view', 'employeeAttendanceHistory', 'selfAttendance'), ctrl.list);
router.get('/photo-checkins/:id', authenticate, permit('photoHistory', 'view', 'employeeAttendanceHistory', 'selfAttendance'), ctrl.getOne);
// Admin/HR can change a photo submission between approved and rejected states.
router.post('/photo-checkins/bulk-verify', authenticate, permit('photoHistory', 'approve'), validate(ctrl.bulkVerifySchema), ctrl.bulkVerify);
router.post('/photo-checkins/:id/verify', authenticate, permit('photoHistory', 'approve'), validate(ctrl.verifySchema), ctrl.verify);
router.delete('/photo-checkins/:id', authenticate, permit('photoHistory', 'delete'), ctrl.remove);

module.exports = router;
