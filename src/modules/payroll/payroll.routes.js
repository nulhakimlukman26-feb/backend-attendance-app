const router = require('express').Router();
const { authenticate } = require('../../middleware/auth');
const ctrl = require('./payroll.controller');
router.use(authenticate);
router.get('/access', ctrl.access);
router.get('/review', ctrl.review);
for (const action of ['calculate', 'approve', 'payments', 'print']) router.post('/' + action, ctrl[action]);
router.use((req, res) =>
  res.status(410).json({ ok: false, error: { message: 'Gunakan /payroll/review. Arsip lama dikarantina.' } }),
);
module.exports = router;
