const express = require('express');
const ctrl = require('./settings.controller');
const { authenticate, permit } = require('../../middleware/auth');
const router = express.Router();

router.get('/', authenticate, permit('settings', 'view'), ctrl.get);
router.put('/', authenticate, permit('settings', 'update'), ctrl.upsert);
router.post('/reset', authenticate, permit('settings', 'reset'), ctrl.reset);
router.post('/test-email', authenticate, permit('settings', 'update'), ctrl.testEmail);
router.get('/email-from', authenticate, permit('settings', 'view'), async (req, res, next) => {
  try {
    const companyId = req.query.companyId || req.user.companyId || req.headers['x-company-id'];
    const { getFromAddressForCompany } = require('../../utils/email');
    const data = await getFromAddressForCompany(companyId);
    res.json({ ok:true, data });
  } catch(e){ next(e); }
});

module.exports = router;
