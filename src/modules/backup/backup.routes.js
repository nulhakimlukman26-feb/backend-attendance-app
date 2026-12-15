const express = require('express');
const ctrl = require('./backup.controller');
const { authenticate, permit } = require('../../middleware/auth');
const router = express.Router();

router.get('/export', authenticate, permit('backup', 'export'), ctrl.exportData);
router.post('/import', authenticate, permit('backup', 'import'), ctrl.importData);

module.exports = router;
