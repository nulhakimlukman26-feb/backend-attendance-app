const jwt = require('jsonwebtoken');

const db = require('../models');
const { tenant } = require('./tenant');
const personal = new Set([
  'GET /auth/me',
  'PATCH /auth/me',
  'GET /companies/',
  'GET /employees/',
  'GET /employees/:id',
  'GET /settings/',
  'GET /contract-types/',
  'GET /regulations/',
  'GET /leave/',
  'POST /leave/',
  'GET /leave/:employeeId/quota',
  'GET /leave/:employeeId/summary',
  'GET /attendance/records',
  'GET /attendance/period-options',
  'GET /attendance/photo-checkins',
  'GET /attendance/photo-checkins/:id',
  'POST /attendance/photo-checkin',
  'POST /attendance/liveness-challenge',
  'POST /attendance/face-enrollment',
  'GET /points/transactions',
  'GET /kpi/scores',
  'GET /payroll/archives',
  'GET /cards/',
]);
exports.authenticate = async (req, res, next) => {
  const deny = () =>
    res.status(403).json({ ok: false, error: { code: 'FORBIDDEN', message: 'Akses ditolak' } });
  const expired = () =>
    res.status(401).json({ ok: false, error: { code: 'INVALID_TOKEN', message: 'Sesi berakhir' } });
  const header = req.get('Authorization');
  const token = header?.startsWith('Bearer ') ? header.slice(7) : req.cookies?.accessToken;
  if (!token) return expired();
  if (!header && req.get('X-Attendance-Client') !== 'web') return deny();
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return expired();
  }
  if (!payload.sid || !payload.sub) return expired();
  try {
    const session = await db.Session.findOne({
      where: { id: payload.sid, userId: payload.sub, expiresAt: { [db.Sequelize.Op.gt]: new Date() } },
      include: [
        { model: db.User, attributes: ['id', 'role', 'employeeId', 'activeCompanyId', 'companyRestricted'] },
      ],
    });
    const account = session?.User;
    if (!account) return expired();
    req.sessionId = payload.sid;
    const resource = req.baseUrl.slice('/api/v1'.length).toLowerCase();
    const action = req.method + ' ' + resource + req.route.path;
    const self = !['ADMIN', 'HR'].includes(account.role);
    const restricted = self || account.companyRestricted;
    if (self && !personal.has(action)) return deny();
    const companyId = account.activeCompanyId;
    if (
      restricted &&
      (resource === '/users' ||
        resource === '/backup' ||
        action === 'POST /auth/register' ||
        (resource === '/companies' && action !== 'GET /companies/') ||
        (resource === '/kpi' && req.route.path.startsWith('/masters') && req.method !== 'GET'))
    )
      return deny();
    if (!companyId && (restricted || !['/auth', '/companies'].includes(resource))) return deny();
    // Explicit placement at creation is allowed for unrestricted HR/admin only.
    if (!restricted && action === 'POST /employees/' && typeof req.body?.companyId === 'string') {
      if (req.get('x-company-id') && req.get('x-company-id') !== companyId) return deny();
      req.user = { sub: account.id, role: account.role, companyId: req.body.companyId };
      req.companyId = req.body.companyId;
      return tenant.run(req.companyId, next);
    }
    if (
      [req.query.companyId, req.body?.companyId, req.get('x-company-id')].some(
        (id) => id != null && id !== companyId,
      )
    )
      return deny();
    if (
      self &&
      (req.params.employeeId || req.query.employeeId) &&
      (req.params.employeeId || req.query.employeeId) !== account.employeeId
    )
      return deny();
    req.user = {
      sub: account.id,
      role: account.role,
      employeeId: account.employeeId,
      companyId,
      restricted,
      self,
    };
    req.companyId = companyId;
    tenant.run(companyId, next);
  } catch (err) {
    next(err);
  }
};

exports.authorize =
  (...roles) =>
  (req, res, next) => {
    if (!req.user) return res.status(401).json({ ok: false, error: { code: 'NO_TOKEN' } });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ ok: false, error: { code: 'FORBIDDEN', message: 'Akses ditolak' } });
    }
    next();
  };

// Optional: extract companyId from JWT or header, validate exists
exports.companyScope = (req, res, next) => {
  const companyId =
    req.user?.companyId || req.headers['x-company-id'] || req.query.companyId || req.body?.companyId;
  if (companyId) req.companyId = companyId;
  else if (req.user?.companyId) req.companyId = req.user.companyId;
  next();
};
