import { attendanceDay } from './attendancePolicy.mjs';
// Also shipped with the standalone Express service. Keep both copies identical.
export function statusKey(value) {
  const key = String(value || '')
    .trim()
    .toUpperCase();
  return (
    {
      ACTIVE: 'TETAP',
      PERMANENT: 'TETAP',
      PKWTT: 'TETAP',
      CONTRACT: 'KONTRAK',
      PKWT: 'KONTRAK',
      DAILY: 'FREELANCE',
      HARIAN: 'FREELANCE',
      PERCOBAAN: 'PROBATION',
    }[key] || key
  );
}

export function probationIssue(emp, asOf) {
  if (statusKey(emp.employmentStatus) !== 'PROBATION') return '';
  const join = new Date(emp.joinDate || NaN);
  if (!Number.isFinite(+join)) return 'Probation perlu tanggal bergabung.';
  const year = join.getUTCFullYear(),
    month = join.getUTCMonth() + 3;
  const limit = new Date(
    Date.UTC(year, month, Math.min(join.getUTCDate(), new Date(Date.UTC(year, month + 1, 0)).getUTCDate())),
  );
  if (asOf >= limit.toISOString().slice(0, 10) || (emp.probationEndDate && asOf > emp.probationEndDate))
    return 'Probation sudah berakhir (maksimal 3 bulan). HR perlu memperbarui status karyawan.';
  if (!emp.probationPkwtt || emp.contractEndDate || statusKey(emp.contractType) === 'KONTRAK')
    return 'Probation hanya untuk PKWTT. Konfirmasi di profil dan periksa tanggal akhir kontrak.';
  return '';
}

const schedule = (settings) =>
  settings.workDays || { 0: false, 1: true, 2: true, 3: true, 4: true, 5: true, 6: true };
export function wageBasis(employee, settings = {}, benefits = {}) {
  const workDays = Object.values(schedule(settings)).filter(Boolean).length;
  const components = (employee.payrollComponents || []).filter((c) => c.isActive !== false);
  const allowance = components
    .filter((c) => ['position', 'allowance'].includes(c.type))
    .reduce((n, c) => n + Number(c.amount), 0);
  const status = statusKey(employee.employmentStatus);
  const dailyOnly =
    status === 'FREELANCE' ||
    employee.payrollType === 'Daily' ||
    (!Number(employee.baseSalary) && Number(employee.dailySalary) > 0);
  const useBase = !dailyOnly && benefits.hasBaseSalary !== false;
  const baseSalary = useBase ? Number(employee.baseSalary || 0) : 0;
  const dailySalaryRate = dailyOnly || benefits.hasDailySalary ? Number(employee.dailySalary || 0) : 0;
  const monthly = baseSalary + dailySalaryRate * (workDays === 5 ? 21 : 25) + allowance;
  return { baseSalary, dailySalaryRate, allowance, monthly, workDays };
}

export function wageWarning(basis, settings, year) {
  const policy = settings.payrollPolicy || {};
  if (policy.microSmall)
    return 'Usaha mikro/kecil • verifikasi kesepakatan upah dan batas bawah yang berlaku.';
  const amount =
    Number(policy.minimumYear || 2026) === Number(year) ? Number(policy.minimumWage ?? 5729876) : 0;
  if (!amount) return 'Atur UMP/UMK tahun ' + year + ' di Konfigurasi.';
  const rp = (n) => 'Rp' + n.toLocaleString('id-ID');
  return basis.monthly < amount
    ? 'Upah setara ' + rp(basis.monthly) + '/bulan di bawah UMP/UMK ' + rp(amount) + ' (' + year + ').'
    : '';
}

function clock(value) {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(value || '').trim());
  return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null;
}

// PP 35/2021 arts. 26, 31–33. Preserve actual minutes for limit warnings.
export function overtimeDay(record, settings, basis) {
  const { date, checkIn, checkOut } = record;
  const weekday = new Date(date).getUTCDay();
  const holiday = (settings.holidays || []).some((h) => String(h?.date || h).slice(0, 10) === date);
  const rest = !schedule(settings)[weekday] || holiday;
  const policy = settings.payrollPolicy || {};
  const short = holiday && basis.workDays === 6 && String(policy.shortDay) === String(weekday);
  const start = clock(checkIn),
    end = clock(checkOut);
  const threshold = clock(settings.overtimeStart || settings.normalEnd || '18:30');
  const incomplete = attendanceDay(record, settings).review;
  const minutes =
    record.wfhEnabled || end == null || incomplete || (start != null && end < start)
      ? 0
      : Math.max(
          0,
          end - (rest ? start + Number(policy.breakMinutes || 0) : Math.max(start ?? 0, threshold)),
        );
  const first = short ? 300 : basis.workDays === 5 ? 480 : 420;
  const bands = rest
    ? [
        [first, 2],
        [60, 3],
        [180, 4],
      ]
    : [
        [60, 1.5],
        [Infinity, 2],
      ];
  const tiers = [];
  let left = minutes;
  for (const [max, factor] of bands) {
    if (left <= 0) break;
    tiers.push({ minutes: Math.min(left, max), factor });
    left -= Math.min(left, max);
  }
  const weighted = tiers.reduce((sum, t) => sum + t.minutes * t.factor, 0);
  const pay = Math.round((basis.monthly * weighted) / (173 * 60));
  const issue =
    incomplete || left > 0
      ? date + ' • periksa jam kerja hari libur/istirahat.'
      : minutes && ![5, 6].includes(basis.workDays)
        ? 'Jadwal lembur harus 5 atau 6 hari kerja.'
        : minutes && holiday && basis.workDays === 6 && policy.shortDay == null
          ? 'Tentukan hari kerja terpendek di Konfigurasi.'
          : minutes && !basis.monthly
            ? 'Dasar upah lembur belum tersedia.'
            : '';
  return { date, rest, holiday, short, minutes, tiers, pay, issue };
}

export function overtimeSummary(days, adjacent = []) {
  const warnings = [],
    weeks = new Map();
  for (const day of [...days, ...adjacent]) {
    if (day.rest || !day.minutes) continue;
    if (day.minutes > 240 && days.includes(day)) warnings.push(day.date + ' • lembur melebihi 4 jam.');
    const monday = new Date(day.date);
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    const key = monday.toISOString().slice(0, 10);
    weeks.set(key, (weeks.get(key) || 0) + day.minutes);
  }
  for (const [key, minutes] of weeks)
    if (minutes > 1080) warnings.push('Pekan ' + key + ' • lembur melebihi 18 jam.');
  return {
    overtimePay: days.reduce((n, d) => n + d.pay, 0),
    overtimeMinutes: days.reduce((n, d) => n + d.minutes, 0),
    overtimeDays: days.filter((d) => d.minutes || d.issue),
    warnings,
    issues: days.map((d) => d.issue).filter(Boolean),
  };
}

export function totals(pay, adjustments = []) {
  const sum = (type) => adjustments.filter((a) => a.type === type).reduce((n, a) => n + Number(a.amount), 0);
  const manualAdditionsTotal = sum('ADDITION');
  const manualMinusAdjustmentsTotal = sum('MINUS_ADJUSTMENT');
  const manualDeductionsTotal = sum('DEDUCTION');
  const grossEarnings =
    pay.harianEarning +
    pay.baseSalary +
    pay.overtimePay +
    pay.orderBonus +
    pay.allowance +
    pay.rewardMedalBonus;
  const totalIncome = grossEarnings + manualAdditionsTotal;
  const totalDeductions =
    pay.cardPenaltyTotal +
    pay.latePenalty +
    pay.errorDeduction +
    pay.employeeDeduction +
    manualDeductionsTotal +
    manualMinusAdjustmentsTotal;
  const takeHomePay = totalIncome - totalDeductions;
  return {
    manualAdjustments: adjustments,
    manualAdditionsTotal,
    manualMinusAdjustmentsTotal,
    manualDeductionsTotal,
    netPenyesuaian: manualAdditionsTotal - manualMinusAdjustmentsTotal,
    grossEarnings,
    totalIncome,
    totalDeductions,
    takeHomePay,
    overLimit: totalDeductions * 2 > totalIncome,
  };
}

export function allocateBonus(roster, orders, rate) {
  const pool = Math.round(orders * rate);
  const totalDays = roster.reduce((sum, row) => sum + row.days, 0);
  const shares = roster
    .map(({ id, days }) => {
      const raw = totalDays ? (pool * days) / totalDays : 0;
      return { id, days, amount: Math.floor(raw), remainder: raw - Math.floor(raw) };
    })
    .sort((a, b) => b.remainder - a.remainder || (a.id < b.id ? -1 : 1));
  let extra = pool - shares.reduce((sum, row) => sum + row.amount, 0);
  // Keep equal attendance together wherever whole-rupiah rounding permits.
  const groups = new Map();
  for (const row of shares) {
    if (!groups.has(row.days)) groups.set(row.days, []);
    groups.get(row.days).push(row);
  }
  const remainder = (group) => group[0].remainder * group.length;
  for (const group of [...groups.values()].sort((a, b) => remainder(b) - remainder(a))) {
    if (extra >= group.length) {
      for (const row of group) row.amount++;
      extra -= group.length;
    }
  }
  for (const row of shares) {
    if (extra <= 0) break;
    if (row.amount === Math.floor((pool * row.days) / totalDays)) {
      row.amount++;
      extra--;
    }
  }
  return { shares, totalDays, pool, orders, rate };
}

export function computePay(employee, settings, input, allocation, adjustments, note, asOf, adjacent = []) {
  const { benefits, days, yellow, red, rewardCount, errorDeduction, targetDays } = input;
  const employeeId = employee.employeeId || employee.id;
  const basis = wageBasis(employee, settings, benefits);
  const { baseSalary, dailySalaryRate, allowance, monthly } = basis;
  const daysPresent = Math.round(days.reduce((n, d) => n + d.value, 0) * 10) / 10;
  const harianEarning = Math.round(dailySalaryRate * daysPresent);
  const overtime = (d) => overtimeDay({ ...d, wfhEnabled: employee.wfhEnabled }, settings, basis);
  const ot = overtimeSummary(days.map(overtime), adjacent.map(overtime));
  const clockDates = days.filter(d => d.checkIn || d.checkOut).map(d=>d.date).sort();
  const issues = [...new Set(ot.issues)];
  if (statusKey(employee.employmentStatus) === 'PROBATION' && !baseSalary && dailySalaryRate)
    issues.push('Probation memerlukan gaji pokok. Periksa pengaturan kontrak.');
  if (days.some(d => attendanceDay(d, settings).review))
    issues.push('Lengkapi atau koreksi jam absensi yang perlu verifikasi.');
  if (dailySalaryRate && benefits.hasDailySalary === false)
    issues.push('Upah harian tidak sesuai hak tipe kontrak. Tinjau profil dan aturan gaji.');
  const probation = probationIssue(employee, asOf);
  if (probation) issues.push(probation);
  if (![baseSalary, dailySalaryRate, allowance].every((v) => Number.isFinite(v) && v >= 0))
    issues.push('Periksa nominal upah dan tunjangan.');
  if (days.some((d) => d.checkIn && d.checkOut && clock(d.checkOut) < clock(d.checkIn)))
    issues.push('Periksa urutan waktu masuk dan pulang. Sif lintas tanggal perlu rekonsiliasi.');
  if (!baseSalary && !dailySalaryRate) issues.push('Periksa upah di profil karyawan.');
  if (benefits.hasOvertimePay === false && ot.overtimeMinutes)
    issues.push('Periksa hak lembur di aturan status karyawan.');
  const employeeDeductionComponents = (employee.payrollComponents || [])
    .filter((c) => c.isActive !== false && c.type === 'deduction')
    .map((c) => ({ name: c.name, amount: Number(c.amount) }));
  const employeeDeduction = employeeDeductionComponents.reduce((n, c) => n + c.amount, 0);
  const lateRate = Number(settings.latePenaltyPerMinute ?? 1000);
  const lateCap = Number(settings.latePenaltyMaxMinutes ?? 30);
  const lateMinutes = days.reduce((n, d) => n + d.lateMinutes, 0);
  const chargedMinutes =
    benefits.hasLatePenalty === false ? 0 : days.reduce((n, d) => n + Math.min(d.lateMinutes, lateCap), 0);
  const latePenalty = chargedMinutes * lateRate;
  const yellowPenalty =
    benefits.hasCardPenalty === false ? 0 : yellow * Number(settings.yellowCardPenalty ?? 30000);
  const redPenalty = benefits.hasCardPenalty === false ? 0 : red * Number(settings.redCardPenalty ?? 150000);
  const rewardMedalRate = Number(settings.rewardMedalBonus ?? 50000);
  const { shares, ...pool } = allocation;
  const share = shares.find((s) => s.id === employeeId);
  if (pool.pool && !pool.totalDays)
    issues.push('Bonus belum memiliki penerima. Periksa status dan kehadiran.');
  const pay = {
    employeeId,
    fullName: employee.fullName,
    department: employee.department,
    jobTitle: employee.jobTitle,
    joinDate: employee.joinDate,
    employmentStatus: employee.employmentStatus,
    asOf,
    daysPresent,
    cutoffStart:clockDates[0],cutoffEnd:clockDates.at(-1),
    targetDays,
    baseSalary,
    baseSalaryEarning: baseSalary,
    harianEarning,
    dailySalaryRate,
    allowance,
    monthly,
    ...ot,
    issues,
    warnings: [...ot.warnings, wageWarning(basis, settings, asOf.slice(0, 4))].filter(Boolean),
    bonus: { ...pool, days: share?.days || 0, eligible: !!share },
    orderBonus: share?.amount || 0,
    rewardCount,
    rewardMedalRate,
    rewardMedalBonus: rewardCount * rewardMedalRate,
    lateRate,
    lateCap,
    lateMinutes,
    chargedMinutes,
    latePenalty,
    yellowCardCount: yellow,
    redCardCount: red,
    yellowPenalty,
    redPenalty,
    cardPenaltyTotal: yellowPenalty + redPenalty,
    errorDeduction,
    employeeDeductionComponents,
    employeeDeduction,
    payrollNote: note || '',
  };
  return { ...pay, ...totals(pay, adjustments) };
}

export function rupiahNumber(raw) {
  if (typeof raw === 'number') return Number.isSafeInteger(raw) && raw >= 0 ? raw : null;
  if (typeof raw !== 'string') return null;
  const value = raw.trim().replace(/^rp\.?\s*/i, '');
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,00)?$/.test(value) && !/^\d+\.00$/.test(value)) return null;
  return rupiahNumber(Number(value.replace(/[.,]00$/, '').replaceAll('.', '')));
}
