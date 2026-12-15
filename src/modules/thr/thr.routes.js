const express = require('express');
const ctrl = require('./thr.controller');
const { authenticate, permit } = require('../../middleware/auth');
const { validate, ThrSettingsSchema } = require('../../middleware/validate');
const router = express.Router();

router.get('/settings', authenticate, permit('thr', 'view'), ctrl.getSettings);
router.put('/settings', authenticate, permit('thr', 'update'), validate(ThrSettingsSchema, 'body'), ctrl.upsertSettings);
router.post('/settings/reset', authenticate, permit('thr', 'update'), ctrl.resetSettings);
router.get('/calculate', authenticate, permit('thr', 'view'), ctrl.calculate);
router.post('/adjustments', authenticate, permit('thr', 'update'), ctrl.upsertAdjustment);
router.delete('/adjustments/:year/:employeeId', authenticate, permit('thr', 'delete'), ctrl.deleteAdjustment);
router.get('/adjustments', authenticate, permit('thr', 'view'), ctrl.listAdjustments);
router.get('/payments', authenticate, permit('thr', 'view'), ctrl.listPayments);
router.put('/payments', authenticate, permit('thr', 'pay'), ctrl.updatePayment);
router.get('/audit-logs', authenticate, permit('thr', 'view'), ctrl.listAuditLogs);

module.exports = router;
