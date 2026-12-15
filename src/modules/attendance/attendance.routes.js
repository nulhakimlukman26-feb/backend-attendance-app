const express = require('express');
const ctrl = require('./attendance.controller');
const { authenticate, permit } = require('../../middleware/auth');
const upload = require('../../middleware/upload');
const rateLimit = require('express-rate-limit');
const { validatePeriodQuery } = require('../../middleware/validate');

const router = express.Router();

const uploadLimiter = rateLimit({
  windowMs: 60*60*1000,
  max: 20,
  message: { ok:false, error:{code:'RATE_LIMIT', message:'Batas upload tercapai, coba lagi nanti'}},
});

router.post('/upload', authenticate, permit('attendance', 'import'), uploadLimiter, upload.single('file'), ctrl.upload);
router.get('/periods', authenticate, permit('attendance', 'view'), validatePeriodQuery, ctrl.listPeriods);
router.get('/periods/:key/summary', authenticate, permit('attendance', 'view'), validatePeriodQuery, ctrl.getSummary);
router.get('/periods/:key', authenticate, permit('attendance', 'view'), validatePeriodQuery, ctrl.getPeriod);
router.patch('/periods/:key/activate', authenticate, permit('attendance', 'update'), ctrl.activatePeriod);
router.delete('/periods/:key', authenticate, permit('attendance', 'delete'), ctrl.deletePeriod);
router.get('/records', authenticate, permit('attendance', 'view', 'employeeDashboard'), validatePeriodQuery, ctrl.listRecords);
router.get('/period-options', authenticate, permit('attendance', 'view'), validatePeriodQuery, ctrl.periodOptions);
router.post('/manual-override', authenticate, permit('attendance', 'update'), ctrl.createOverride);
router.delete('/manual-override', authenticate, permit('attendance', 'delete'), ctrl.deleteOverride);
router.get('/manual-overrides', authenticate, permit('attendance', 'view'), validatePeriodQuery, ctrl.listOverrides);
router.get('/upload-logs', authenticate, permit('uploadHistory', 'view'), ctrl.listUploadLogs);
router.delete('/upload-logs/:id', authenticate, permit('uploadHistory', 'delete'), ctrl.deleteUploadLog);

module.exports = router;
