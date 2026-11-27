const express = require('express');
const rateLimit = require('express-rate-limit');
const ctrl = require('./documents.controller');
const { authenticate, authorize } = require('../../middleware/auth');
const { documentUpload } = require('../../middleware/documentUpload');

const router = express.Router();
const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 200,
  message: { ok: false, error: { code: 'RATE_LIMIT', message: 'Batas upload arsip tercapai, coba lagi nanti' } },
  standardHeaders: true,
  legacyHeaders: false,
});

router.get('/', authenticate, authorize('ADMIN', 'HR', 'MANAGER'), ctrl.list);
router.post('/', authenticate, authorize('ADMIN', 'HR'), uploadLimiter, documentUpload.single('file'), ctrl.upload);
router.get('/:id/file-url', authenticate, authorize('ADMIN', 'HR', 'MANAGER'), ctrl.fileUrl);
router.delete('/:id', authenticate, authorize('ADMIN', 'HR'), ctrl.remove);

module.exports = router;
