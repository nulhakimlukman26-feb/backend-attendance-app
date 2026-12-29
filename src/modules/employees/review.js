const db = require('../../models');
const { probationIssue, statusKey } = require('../payroll/payrollRules.mjs');
const { jakartaToday } = require('../payroll/attendancePolicy.mjs');

// Diagnostics only. Never infer a contract, salary, account or historical log.
module.exports = async (req, res, next) => {
  try {
    const where = { companyId: req.companyId };
    const [employees, departments, periods, logs, allowances, masters] = await Promise.all([
      db.Employee.findAll({
        where,
        attributes: [
          'id',
          'fullName',
          'employmentStatus',
          'employeeStatus',
          'department',
          'joinDate',
          'baseSalary',
          'dailySalary',
          'probationEndDate',
        ],
      }),
      db.Department.findAll({ where, attributes: ['name'] }),
      db.AttendancePeriod.findAll({ where, attributes: ['key', 'fileName'] }),
      db.UploadLog.findAll({ where, attributes: ['periodKey', 'status'] }),
      db.PositionAllowance.findAll({ where, attributes: ['jobTitle', 'amount'] }),
      db.KpiMaster.findAll({ attributes: ['name', 'weight', 'department', 'jobTitle', 'status'] }),
    ]);
    const accounts = await db.User.findAll({
      where: { employeeId: employees.map((e) => e.id), activeCompanyId: req.companyId },
      attributes: ['employeeId'],
    });
    const linked = new Set(accounts.map((a) => a.employeeId));
    const names = new Set(departments.map((d) => d.name.trim().toLowerCase()));
    const flags = [];
    const flag = (source, reason) => flags.push({ source, reason });
    const test = (name) => /(^|\W)(test(ing)?|dummy|uji coba)(\W|$)/i.test(name);
    for (const e of employees) {
      if (/draft|resign|exit|nonaktif|inactive/i.test(e.employeeStatus + ' ' + e.employmentStatus)) continue;
      const label = e.id + ' · ' + e.fullName;
      if (!linked.has(e.id)) flag(label, 'Belum ada akun tertaut di perusahaan ini');
      if (!names.has(e.department?.trim().toLowerCase()))
        flag(label, 'Periksa departemen ' + (e.department || 'kosong'));
      if (statusKey(e.employmentStatus) === 'PROBATION') {
        const issue = probationIssue(e, jakartaToday());
        if (issue) flag(label, issue);
        if (!Number(e.baseSalary) && Number(e.dailySalary))
          flag(label, 'Probation dengan upah harian tanpa gaji pokok');
      }
      if (!Number(e.baseSalary) && !Number(e.dailySalary)) flag(label, 'Periksa upah kosong');
    }
    for (const d of departments) if (test(d.name)) flag(d.name, 'Periksa kemungkinan departemen uji');
    for (const p of periods) {
      if (test(p.fileName)) flag(p.key, 'Periksa berkas ' + p.fileName);
      if (p.fileName && !logs.some((l) => l.periodKey === p.key && l.status !== 'FAILED'))
        flag(p.key, 'Periode tanpa log impor berhasil');
    }
    const weights = new Map();
    for (const k of masters) {
      if (test(k.name)) flag(k.name, 'Periksa kemungkinan KPI uji di master bersama');
      if (/inactive|nonaktif/i.test(k.status)) continue;
      const group = [k.department, k.jobTitle].filter(Boolean).join(' / ') || 'Umum';
      weights.set(group, (weights.get(group) || 0) + Number(k.weight || 0));
    }
    for (const [group, total] of weights)
      if (Math.abs(total - 100) > 0.001) flag(group, 'Bobot KPI master bersama ' + total + '%');
    const zero = allowances.filter((a) => !Number(a.amount)).map((a) => a.jobTitle);
    if (zero.length) flag('Tunjangan jabatan', 'Periksa nominal nol untuk ' + zero.join(', '));
    res.json({ ok: true, data: { flags } });
  } catch (e) {
    next(e);
  }
};
