// Shared by the web and API builds. All dates here are WIB calendar keys.
export const jakartaToday = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
export function workday(date, settings) {
  const day = new Date(date + 'T00:00:00Z').getUTCDay();
  return (
    (settings.workDays?.[day] ?? day !== 0) && !(settings.holidays || []).some((h) => (h?.date || h) === date)
  );
}
export function countWorkdays(start, end, settings) {
  if (!start || !end || end < start || start.slice(0, 4) !== end.slice(0, 4)) return 0;
  let total = 0;
  for (let d = Date.parse(start); d <= Date.parse(end); d += 86400000)
    if (workday(new Date(d).toISOString().slice(0, 10), settings)) total++;
  return total;
}
export function nextWorkday(date, settings) {
  for (let i = 0; i < 366; i++) {
    const key = new Date(Date.parse(date) + i * 86400000).toISOString().slice(0, 10);
    if (workday(key, settings)) return key;
  }
  return '';
}
export function annualBalance(employee, settings, leaves, date = jakartaToday()) {
  const policy = settings.leavePolicy || {};
  const title = (employee.jobTitle || '').trim().toLowerCase();
  const roles = policy.roleQuotas || [
    { jobTitle: 'Founder', quota: 24 },
    { jobTitle: 'Direktur', quota: 24 },
    { jobTitle: 'Manager', quota: 14 },
    { jobTitle: 'Supervisor', quota: 14 },
  ];
  const role = roles.find((r) => r.jobTitle && title.includes(r.jobTitle.trim().toLowerCase()));
  const joined = employee.joinDate;
  const year = Number(date.slice(0, 4));
  const years = joined ? year - Number(joined.slice(0, 4)) - Number(date.slice(5) < joined.slice(5)) : 0;
  const eligible = years >= (policy.minServiceYears ?? 1);
  const base = Number(role?.quota ?? policy.defaultQuota ?? 12);
  const override = policy.overrides?.[employee.employeeId || employee.id];
  const quota = eligible
    ? Math.max(0, Number(override?.customQuota ?? base) + Number(override?.adjustment ?? 0))
    : 0;
  const anniversary = policy.resetMethod === 'ANNIVERSARY' && joined;
  const suffix = anniversary ? joined.slice(4) : '-01-01';
  const firstYear = year - Number(date.slice(4) < suffix);
  const start = firstYear + suffix;
  const end = firstYear + 1 + suffix;
  let used = 0,
    pending = 0;
  for (const row of leaves) {
    if (row.type !== 'CUTI' || row.startDate < start || row.startDate >= end) continue;
    if (row.status === 'APPROVED') used += Number(row.totalDays);
    if (row.status === 'PENDING') pending += Number(row.totalDays);
  }
  return {
    quota,
    base,
    used,
    pending,
    remaining: Math.max(0, quota - used),
    available: Math.max(0, quota - used - pending),
    year,
    eligible,
    years,
    start,
    end,
    role: role?.jobTitle || 'Standar Umum',
  };
}
export function minutes(time) {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(time || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
export function attendanceDay({ date, checkIn, checkOut }, settings = {}) {
  const start = minutes(checkIn),
    end = minutes(checkOut);
  const normal = minutes(settings.normalStart) ?? 540;
  const lateMinutes = start == null ? 0 : Math.max(0, start - normal);
  const invalid =
    (checkIn && start == null) || (checkOut && end == null) || (start != null && end != null && end <= start);
  const missing = start == null || end == null;
  const empty = !checkIn && !checkOut;
  const minimum = settings.payrollPolicy?.minimumAttendanceMinutes ?? 60;
  const short = !missing && end - start < minimum;
  const review = !empty && (invalid || missing || short);
  const dataStatus = empty
    ? 'Tidak ada absen'
    : invalid
      ? 'Jam tidak valid'
      : missing
        ? 'Data Tidak Lengkap'
        : short
          ? 'Durasi singkat'
          : 'Valid';
  const credit = empty || review ? 0 : start >= 720 ? 0.5 : 1;
  const holiday = (settings.holidays || []).some((h) => (h?.date || h) === date);
  const value = holiday ? Math.round(credit * Number(settings.holidayMultiplier ?? 1.4) * 100) / 100 : credit;
  const cap = settings.latePenaltyMaxMinutes ?? 30;
  const chargedMinutes = Math.min(cap, lateMinutes);
  return {
    value,
    review,
    invalid: Boolean(invalid),
    dataStatus,
    lateMinutes,
    chargedMinutes,
    latePenalty: chargedMinutes * (settings.latePenaltyPerMinute ?? 1000),
    isLate: lateMinutes > 0,
    isHeavyLate: lateMinutes > cap,
    status: empty ? 'Tidak Hadir' : review ? 'Perlu verifikasi' : credit === 0.5 ? 'Hadir (½ Hari)' : 'Hadir',
  };
}
