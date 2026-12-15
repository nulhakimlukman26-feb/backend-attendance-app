const db = require('../../models');
const { month, required, overlap } = require('./review');

// Master data and time punches are evidence, never implicit payroll rules.
async function sources(companyId, periodKey, transaction) {
  const { start, end } = month(periodKey);
  const { Op } = db.Sequelize;
  const options = { transaction, order: [['id', 'ASC']], raw: true };
  const attendance = await db.AttendanceRecord.findAll({
    ...options,
    where: { companyId, date: { [Op.between]: [start, end] } },
    attributes: ['id', 'employeeId', 'date', 'checkIn', 'checkOut', 'status', 'dataStatus'],
  });
  const leaves = await db.LeaveRecord.findAll({
    ...options,
    where: { companyId, status: 'APPROVED', startDate: { [Op.lte]: end }, endDate: { [Op.gte]: start } },
    attributes: ['id', 'employeeId', 'startDate', 'endDate', 'type', 'paidType'],
  });
  return { attendance, leaves };
}
function reconcile(input, employees, { attendance, leaves }, periodKey) {
  const { start, end } = month(periodKey);
  const conflicts = [];
  for (const person of input.people) {
    const id = person.employeeId;
    const emp = employees.find((e) => e.id === id);
    const days = person.jobs.filter((j) => overlap(j, { start, end })).flatMap((j) => j.days);
    const punches = attendance.filter((a) => a.employeeId === id);
    const issues = new Set();
    if (
      !emp.joinDate ||
      !person.jobs.some((j) => j.joined === emp.joinDate || j.start === emp.joinDate) ||
      person.fullName !== emp.fullName
    )
      issues.add('Identitas atau tanggal masuk berbeda dari master');
    if (days.length && !punches.length) issues.add('Data presensi belum tersedia di aplikasi');
    for (const d of days) {
      if (!d || d.date < start || d.date > end) continue;
      const records = punches.filter((a) => a.date === d.date);
      if (
        d.kind === 'kerja' &&
        (records.length !== 1 ||
          !records[0].checkIn ||
          !records[0].checkOut ||
          records[0].checkIn.slice(0, 5) !== d.in.slice(11) ||
          records[0].checkOut.slice(0, 5) !== d.out.slice(11) ||
          d.in.slice(0, 10) !== d.out.slice(0, 10))
      )
        issues.add('Periksa sif ' + d.date);
      if (
        ['izin', 'cuti', 'sakit'].includes(d.kind) &&
        !leaves.some(
          (l) =>
            l.employeeId === id &&
            l.startDate <= d.date &&
            l.endDate >= d.date &&
            l.type === d.kind.toUpperCase(),
        )
      )
        issues.add('Bukti izin ' + d.date);
    }
    for (const p of punches) {
      if ((p.checkIn || p.checkOut) && !days.some((d) => d?.date === p.date && d.kind === 'kerja'))
        issues.add('Presensi di luar jadwal ' + p.date);
    }
    for (const l of leaves.filter((l) => l.employeeId === id)) {
      const ds = days.filter(
        (d) =>
          d && d.date >= l.startDate && d.date <= l.endDate && !['libur', 'tidak terjadwal'].includes(d.kind),
      );
      if (
        !ds.length ||
        ds.some((d) => d.kind !== l.type.toLowerCase() || d.paid > 0 !== (l.paidType === 'PAID'))
      )
        issues.add('Periksa izin ' + l.id);
    }
    if (issues.size) {
      required(
        person.reconciliation,
        id + ' · ' + [...issues].join(', ') + ' · Referensi rekonsiliasi HR (reconciliation)',
      );
      conflicts.push({ employeeId: id, issues: [...issues], reference: person.reconciliation });
    }
  }
  return conflicts;
}
module.exports = { sources, reconcile };
