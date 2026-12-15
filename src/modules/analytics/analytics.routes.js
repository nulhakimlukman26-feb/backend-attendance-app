const express = require('express');
const ctrl = require('./analytics.controller');
const { authenticate, permit } = require('../../middleware/auth');
const { validatePeriodQuery } = require('../../middleware/validate');
const router = express.Router();

router.get('/overview', authenticate, permit('dashboard', 'view'), validatePeriodQuery, ctrl.overview);
router.get('/by-department', authenticate, permit('dashboard', 'view'), validatePeriodQuery, ctrl.byDepartment);
router.get('/by-employee/:id', authenticate, permit('dashboard', 'view'), validatePeriodQuery, ctrl.byEmployee);
router.get('/calendar', authenticate, permit('dashboard', 'view'), validatePeriodQuery, ctrl.calendar);

module.exports = router;
