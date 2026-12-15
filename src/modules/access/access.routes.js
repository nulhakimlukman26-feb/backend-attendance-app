const router = require('express').Router();
const { authenticate, superOnly } = require('../../middleware/auth');
const { roles, features, defaults, valid } = require('./policy');
const db = require('../../models');
router.use(authenticate, superOnly);
router.get('/', async (req, res, next) => {
  try {
    const stored = await db.RolePermission.findAll();
    const policies = roles.map((role) => {
      const row = stored.find((r) => r.role === role);
      return {
        role,
        permissions: row?.permissions ?? defaults(role),
        revision: row?.revision ?? 0,
        updatedBy: row?.updatedBy,
        updatedAt: row?.updatedAt,
      };
    });
    res.json({ ok: true, data: { features, policies } });
  } catch (err) {
    next(err);
  }
});
router.put('/:role', async (req, res, next) => {
  const { role } = req.params;
  const { permissions, revision } = req.body || {};
  if (!roles.includes(role) || !valid(permissions) || !Number.isSafeInteger(revision) || revision < 0)
    return res.status(422).json({ ok: false, error: { message: 'Peran atau izin tidak valid' } });
  const conflict = () =>
    res
      .status(409)
      .json({ ok: false, error: { message: 'Izin sudah berubah. Muat ulang sebelum menyimpan.' } });
  try {
    const change = { permissions, revision: revision + 1, updatedBy: req.user.sub };
    if (!revision) await db.RolePermission.create({ ...change, role });
    else {
      const [count] = await db.RolePermission.update(change, { where: { role, revision } });
      if (!count) return conflict();
    }
    res.json({ ok: true, data: { role, ...change } });
  } catch (err) {
    if (err.name === 'SequelizeUniqueConstraintError') return conflict();
    next(err);
  }
});
module.exports = router;
