const express = require('express');
const ctrl = require('./users.controller');
const { authenticate, permit } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const { createUserSchema, updateUserSchema, resetPasswordSchema } = require('./users.validation');

const router = express.Router();

// Delegated account management is further restricted by target role.
// (Self-service profile/password stays on PATCH /auth/me.)
router.get('/', authenticate, permit('userAccounts', 'view'), ctrl.list);
router.post('/', authenticate, permit('userAccounts', 'create'), validate(createUserSchema), ctrl.create);
router.get('/:id', authenticate, permit('userAccounts', 'view'), ctrl.getOne);
router.patch('/:id', authenticate, permit('userAccounts', 'update'), validate(updateUserSchema), ctrl.update);
router.delete('/:id', authenticate, permit('userAccounts', 'delete'), ctrl.remove);
router.post('/:id/reset-password', authenticate, permit('userAccounts', 'resetPassword'), validate(resetPasswordSchema), ctrl.resetPassword);

module.exports = router;
