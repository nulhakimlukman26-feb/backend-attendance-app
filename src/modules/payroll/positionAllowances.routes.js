const express = require('express');
const ctrl = require('./positionAllowances.controller');
const { authenticate, permit } = require('../../middleware/auth');
const router = express.Router();
router.get('/', authenticate, permit('tunjanganJabatan', 'view'), ctrl.list);
router.post('/', authenticate, permit('tunjanganJabatan', 'update'), ctrl.upsert);
router.delete('/:id', authenticate, permit('tunjanganJabatan', 'delete'), ctrl.remove);
module.exports = router;
