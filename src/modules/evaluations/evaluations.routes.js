const express = require('express');
const ctrl = require('./evaluations.controller');
const { authenticate, permit } = require('../../middleware/auth');
const router = express.Router();
router.get('/', authenticate, permit('kpiEvaluations', 'view'), ctrl.list);
router.post('/', authenticate, permit('kpiEvaluations', 'create'), ctrl.upsert);
router.get('/:id', authenticate, permit('kpiEvaluations', 'view'), ctrl.getOne);
router.delete('/:id', authenticate, permit('kpiEvaluations', 'delete'), ctrl.remove);
module.exports = router;
