const express = require('express');
const ctrl = require('./departments.controller');
const { authenticate, permit } = require('../../middleware/auth');
const router = express.Router();

router.get('/', authenticate, permit('departments', 'view'), ctrl.list);
router.post('/', authenticate, permit('departments', 'create'), ctrl.create);
router.get('/:id', authenticate, permit('departments', 'view'), ctrl.getOne);
router.patch('/:id', authenticate, permit('departments', 'update'), ctrl.update);
router.delete('/:id', authenticate, permit('departments', 'delete'), ctrl.remove);
router.post('/auto-seed', authenticate, permit('departments', 'create'), ctrl.autoSeed);

// contract-types nested but separate routes mounted same router prefix differently
module.exports = router;
