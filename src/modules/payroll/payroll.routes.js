const express = require('express');
const ctrl = require('./payroll.controller');
const { authenticate, authorize } = require('../../middleware/auth');
const router = express.Router();

router.post('/calculate', authenticate, authorize('ADMIN', 'HR'), ctrl.calculate);
router.post('/snapshots', authenticate, authorize('ADMIN', 'HR'), ctrl.createSnapshot);
router.get('/snapshots', authenticate, authorize('ADMIN', 'HR'), ctrl.listSnapshots);
router.get('/snapshots/:periodKey/:employeeId', authenticate, authorize('ADMIN', 'HR'), ctrl.getSnapshot);
router.post('/archive', authenticate, authorize('ADMIN', 'HR'), ctrl.archivePayslip);
router.get('/archives', authenticate, ctrl.listArchives);
router.get('/orders', authenticate, authorize('ADMIN', 'HR'), ctrl.getOrders);
router.post('/orders', authenticate, authorize('ADMIN', 'HR'), ctrl.setOrders);
router.post('/archives/:id/payment', authenticate, authorize('ADMIN', 'HR'), ctrl.payment);
router.post('/archives/:id/cancel', authenticate, authorize('ADMIN'), ctrl.cancel);

module.exports = router;
