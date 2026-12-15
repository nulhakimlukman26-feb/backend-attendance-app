const express = require('express');
const ctrl = require('./employees.controller');
const { authenticate, permit } = require('../../middleware/auth');
const upload = require('../../middleware/upload');

const router = express.Router();

router.get('/', authenticate, permit('employees', 'view', 'employeeDashboard', 'employeeLeave', 'selfAttendance', 'employeeAttendanceHistory'), ctrl.list);
router.post('/', authenticate, permit('employees', 'create'), ctrl.create);
router.post('/import', authenticate, permit('employees', 'import'), upload.single('file'), ctrl.importXlsx);
router.get('/:id', authenticate, permit('employees', 'view'), ctrl.getOne);
router.patch('/:id', authenticate, permit('employees', 'update'), ctrl.update);
router.delete('/:id', authenticate, permit('employees', 'delete'), ctrl.remove);
router.post('/:id/resign', authenticate, permit('employees', 'update'), ctrl.resign);
router.post('/:id/reactivate', authenticate, permit('employees', 'update'), ctrl.reactivate);
router.get('/:id/evaluations', authenticate, permit('kpiEvaluations', 'view'), ctrl.getEvaluations);

module.exports = router;
