const db = require('../models');

async function getStaffReadScope(req, companyId, employeeId, selfOnly = req.user.role === 'STAFF') {
  if (!selfOnly) return { companyId, employeeId };
  const user = await db.User.findByPk(req.user.sub, { attributes: ['employeeId'] });
  const employee = user?.employeeId && await db.Employee.findByPk(user.employeeId, {
    attributes: ['id', 'companyId'],
  });
  if (!employee || (employeeId && String(employeeId) !== String(employee.id)) ||
      (companyId && String(companyId) !== String(employee.companyId))) {
    throw Object.assign(new Error('Akses data karyawan ditolak'), { status: 403, code: 'FORBIDDEN' });
  }
  return { companyId: employee.companyId, employeeId: employee.id };
}

module.exports = { getStaffReadScope };
