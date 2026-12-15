const roles = ['ADMIN', 'HR', 'MANAGER', 'STAFF'];
const crud = 'create update delete';
const definitions = {
  dashboard: ['Dashboard'],
  attendance: ['Rekap dan detail absensi', 'update delete import export'],
  photoHistory: ['Riwayat dan verifikasi foto', 'create approve delete'],
  leave: ['Cuti, sakit dan izin', crud + ' approve'],
  employees: ['Data karyawan', crud + ' import export'],
  userAccounts: ['Akun pengguna', crud + ' resetPassword'],
  departments: ['Departemen', crud],
  contractTypes: ['Tipe kontrak', crud],
  pelanggaranOverview: ['Ringkasan sanksi dan reward'],
  discipline: ['Sanksi dan reward', crud],
  financeOverview: ['Ringkasan keuangan'],
  tunjanganJabatan: ['Tunjangan jabatan', 'update delete'],
  payrollComponents: ['Pendapatan dan potongan', crud],
  payroll: ['Payroll dan slip gaji', 'create update approve pay print export'],
  thr: ['THR', 'update delete pay export'],
  performanceOverview: ['Ringkasan performa'],
  kpiEvaluations: ['Penilaian karyawan', crud + ' export'],
  kpiMasters: ['Target KPI', crud],
  kpiConfig: ['Konfigurasi KPI', 'update'],
  uploadHistory: ['Riwayat unggah', 'delete'],
  archive: ['Dokumen arsip', 'create delete download'],
  backup: ['Cadangan data', 'import export'],
  company: ['Perusahaan', crud + ' switch'],
  regulations: ['Peraturan', 'update delete'],
  sop: ['SOP', crud],
  settings: ['Pengaturan', 'update reset'],
  employeeDashboard: ['Dashboard saya'],
  employeePayslip: ['Slip saya', 'print'],
  employeeLeave: ['Pengajuan saya', 'create'],
  employeeAttendanceHistory: ['Riwayat kehadiran saya'],
  selfAttendance: ['Absensi foto saya', 'create'],
};
const features = Object.entries(definitions).map(([key, [label, extra]]) => ({
  key,
  label,
  actions: ['view', ...(extra ? extra.split(' ') : [])],
}));
const all = Object.fromEntries(features.map((f) => [f.key, f.actions]));
function defaults(role) {
  if (role === 'SUPER_ADMIN') return all;
  if (!roles.includes(role)) return {};
  if (role === 'ADMIN') {
    const { payroll, ...others } = all;
    return others;
  }
  return {
    employeeDashboard: ['view'],
    employeeLeave: ['view', 'create'],
    employeePayslip: ['view', 'print'],
    employeeAttendanceHistory: ['view'],
    selfAttendance: ['view', 'create'],
    regulations: ['view'],
    ...(role === 'HR' ? { photoHistory: all.photoHistory } : {}),
  };
}
function valid(map) {
  return (
    !!map &&
    typeof map === 'object' &&
    !Array.isArray(map) &&
    Object.entries(map).every(
      ([key, actions]) =>
        Object.hasOwn(all, key) &&
        Array.isArray(actions) &&
        actions.includes('view') &&
        new Set(actions).size === actions.length &&
        actions.every((a) => all[key].includes(a)),
    )
  );
}
async function policy(user) {
  const role = user.role;
  if (role === 'SUPER_ADMIN') return all;
  if (!roles.includes(role)) return {};
  const saved = await require('../../models').RolePermission.findByPk(role);
  if (saved) return valid(saved.permissions) ? saved.permissions : {};
  const permissions = defaults(role);
  // Keep existing per-company payroll grants until the first explicit role policy is saved.
  const grant = (name) =>
    user.id &&
    (process.env['PAYROLL_' + name] || '').split(',').includes(user.activeCompanyId + ':' + user.id);
  const hr = ['ADMIN', 'HR'].includes(role) && grant('REVIEWERS');
  const finance = grant('FINANCE');
  if (hr || finance)
    permissions.payroll = [
      'view',
      'print',
      'export',
      ...(hr ? ['create', 'update'] : []),
      ...(finance ? ['approve', 'pay'] : []),
    ];
  return permissions;
}
module.exports = { roles, features, defaults, valid, policy };
