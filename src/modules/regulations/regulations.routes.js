const express = require('express');
const ctrl = require('./regulations.controller');
const { authenticate, permit } = require('../../middleware/auth');
const router = express.Router();
router.get('/', authenticate, permit('regulations', 'view'), ctrl.list);
router.put('/', authenticate, permit('regulations', 'update'), ctrl.upsert);
router.delete('/:id', authenticate, permit('regulations', 'delete'), ctrl.remove);
module.exports = router;
