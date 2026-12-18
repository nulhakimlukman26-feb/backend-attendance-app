const { wageBasis, overtimeDay } = require('../modules/payroll/payrollRules.mjs');

// "09:15" / "09:15:00" -> minutes since midnight, or null when missing/invalid.
function toMinutes(str) {
  if (str === null || str === undefined) return null;
  const m = String(str).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

function settingsOrDefaults(settings) {
  const s = settings && typeof settings.toJSON === 'function' ? settings.toJSON() : (settings || {});
  return {
    normalStart: s.normalStart || '09:00',
    overtimeStart: s.overtimeStart || '18:30',
    latePenaltyPerMinute: s.latePenaltyPerMinute !== undefined && s.latePenaltyPerMinute !== null
      ? parseInt(s.latePenaltyPerMinute, 10) : 1000,
    latePenaltyMaxMinutes: s.latePenaltyMaxMinutes !== undefined && s.latePenaltyMaxMinutes !== null
      ? parseInt(s.latePenaltyMaxMinutes, 10) : 30,
    maxOvertimeMinutes: s.maxOvertimeMinutes !== undefined && s.maxOvertimeMinutes !== null
      ? parseInt(s.maxOvertimeMinutes, 10) : 240,
  };
}

// Per-day result: { lateMinutes, lateDeduction, overtimeMinutes, overtimePay }.
// Missing/invalid times contribute 0 (e.g. absent or half-day rows).
function calcDay({ date, checkIn, checkOut }, settings = {}, employee = {}) {
  const cfg = settingsOrDefaults(settings);
  const inMin = toMinutes(checkIn);
  const outMin = toMinutes(checkOut);
  const startMin = toMinutes(cfg.normalStart);
  const lateMinutes = inMin != null && outMin != null && inMin < 720 && outMin >= inMin && startMin != null
    ? Math.max(0,inMin-startMin) : 0;
  const chargedMinutes = Math.min(lateMinutes,Math.max(cfg.latePenaltyMaxMinutes,0));
  const lateDeduction = chargedMinutes * Math.max(cfg.latePenaltyPerMinute,0);
  const ot = overtimeDay({date,checkIn,checkOut,wfhEnabled:employee.wfhEnabled},settings,wageBasis(employee,settings));
  return { lateMinutes, chargedMinutes, lateDeduction, overtimeMinutes:ot.minutes, overtimePay:ot.pay, ot };
}

function zeroTotals() {
  return { lateMinutes: 0, lateDeduction: 0, overtimeMinutes: 0, overtimePay: 0 };
}

function addTotals(a, b) {
  return {
    lateMinutes: a.lateMinutes + b.lateMinutes,
    lateDeduction: a.lateDeduction + b.lateDeduction,
    overtimeMinutes: a.overtimeMinutes + b.overtimeMinutes,
    overtimePay: a.overtimePay + b.overtimePay,
  };
}

module.exports = { toMinutes, settingsOrDefaults, calcDay, zeroTotals, addTotals };
