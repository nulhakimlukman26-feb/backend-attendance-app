const express = require('express');
const ctrl = require('./points.controller');
const { authenticate, permit } = require('../../middleware/auth');
const { validatePeriodQuery } = require('../../middleware/validate');
const router = express.Router();

router.get('/transactions', authenticate, permit('discipline', 'view', 'employeeDashboard'), validatePeriodQuery, ctrl.listTransactions);
router.post('/transactions', authenticate, permit('discipline', 'create'), ctrl.createTransaction);
router.patch('/transactions/:id', authenticate, permit('discipline', 'update'), ctrl.updateTransaction);
router.delete('/transactions/:id', authenticate, permit('discipline', 'delete'), ctrl.deleteTransaction);
router.get('/status/:employeeId', authenticate, permit('discipline', 'view'), validatePeriodQuery, ctrl.status);
router.get('/report/:employeeId', authenticate, permit('discipline', 'view'), validatePeriodQuery, ctrl.report);
router.get('/periods', authenticate, permit('discipline', 'view'), ctrl.periods);

module.exports = router;
