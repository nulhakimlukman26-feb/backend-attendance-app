const express = require('express');
const ctrl = require('./companies.controller');
const { authenticate, permit } = require('../../middleware/auth');
const upload = require('../../middleware/upload');

const router = express.Router();

router.get('/', authenticate, ctrl.list);
router.post('/', authenticate, permit('company', 'create'), ctrl.create);
router.get('/:id', authenticate, permit('company', 'view'), ctrl.getOne);
router.patch('/:id', authenticate, permit('company', 'update'), ctrl.update);
router.delete('/:id', authenticate, permit('company', 'delete'), ctrl.remove);
router.post('/:id/activate', authenticate, permit('company', 'switch'), ctrl.activate);
router.post('/:id/logo', authenticate, permit('company', 'update'), upload.single('logo'), ctrl.uploadLogo);

module.exports = router;
