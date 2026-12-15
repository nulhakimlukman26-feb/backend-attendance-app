const express = require('express');
const ctrl = require('./cards.controller');
const { authenticate, permit } = require('../../middleware/auth');
const router = express.Router();
router.get('/', authenticate, permit('discipline', 'view'), ctrl.list);
router.post('/', authenticate, permit('discipline', 'update'), ctrl.upsert);
router.delete('/:id', authenticate, permit('discipline', 'delete'), ctrl.remove);
module.exports = router;
