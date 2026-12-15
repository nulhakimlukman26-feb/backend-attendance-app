const express = require('express');
const rateLimit = require('express-rate-limit');
const ctrl = require('./documents.controller');
const { authenticate, permit } = require('../../middleware/auth');
const { documentUpload } = require('../../middleware/documentUpload');

const router = express.Router();
const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 200,
  message: { ok: false, error: { code: 'RATE_LIMIT', message: 'Batas upload arsip tercapai, coba lagi nanti' } },
  standardHeaders: true,
  legacyHeaders: false,
});

router.get('/', authenticate, permit('archive', 'view'), ctrl.list);
router.post('/', authenticate, permit('archive', 'create'), uploadLimiter, documentUpload.single('file'), ctrl.upload);
router.get('/:id/file-url', authenticate, permit('archive', 'download'), ctrl.fileUrl);
router.delete('/:id', authenticate, permit('archive', 'delete'), ctrl.remove);

module.exports = router;
