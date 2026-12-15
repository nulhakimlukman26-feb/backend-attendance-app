const express = require('express');
const ctrl = require('./payrollComponents.controller');
const { authenticate, permit } = require('../../middleware/auth');
const router = express.Router();
router.get('/', authenticate, permit('payrollComponents', 'view'), ctrl.list);
router.post('/', authenticate, permit('payrollComponents', 'create'), ctrl.create);
router.patch('/:id', authenticate, permit('payrollComponents', 'update'), ctrl.update);
router.delete('/:id', authenticate, permit('payrollComponents', 'delete'), ctrl.remove);
module.exports = router;
