const jwt = require('jsonwebtoken');
const db = require('../models');
const { policy } = require('../modules/access/policy');
const deny = (res) =>
  res.status(403).json({ ok: false, error: { code: 'FORBIDDEN', message: 'Akses fitur ditolak' } });
exports.authenticate = async (req, res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer '))
    return res.status(401).json({ ok: false, error: { code: 'NO_TOKEN', message: 'Token tidak ditemukan' } });
  let payload;
  try {
    payload = jwt.verify(header.slice(7), process.env.JWT_SECRET);
  } catch {
    return res
      .status(401)
      .json({ ok: false, error: { code: 'INVALID_TOKEN', message: 'Token tidak valid atau kedaluwarsa' } });
  }
  try {
    const user = await db.User.findOne({
      where: { id: payload.sub, role: payload.role },
      attributes: ['id', 'role', 'activeCompanyId', 'employeeId'],
    });
    if (!user)
      return res
        .status(401)
        .json({ ok: false, error: { code: 'SESSION_CHANGED', message: 'Akun berubah. Masuk kembali.' } });
    req.user = { ...payload, companyId: user.activeCompanyId, employeeId: user.employeeId };
    req.permissions = await policy(user);
    req.can = (key, action = 'view') =>
      req.user.role === 'SUPER_ADMIN' || req.permissions[key]?.includes(action) === true;
    res.set('Cache-Control', 'no-store');
    next();
  } catch (err) {
    next(err);
  }
};
exports.superOnly = (req, res, next) => (req.user.role === 'SUPER_ADMIN' ? next() : deny(res));
exports.permit =
  (feature, action = 'view', ...alternatives) =>
  (req, res, next) => {
    const self = req.query.self === 'true' || req.body?.self === true || req.body?.self === 'true';
    if (!self || !alternatives.length) {
      if (req.can(feature, action)) return next();
    }
    if (alternatives.some((key) => req.can(key, action))) {
      req.selfOnly = true;
      return next();
    }
    return deny(res);
  };
