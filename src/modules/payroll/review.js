'use strict';

function check(ok, message) {
  if (!ok) throw Object.assign(new Error(message), { status: 422 });
}
function required(value, label) {
  check(typeof value === 'string' && value.trim(), label + ' wajib diisi');
  return value.trim();
}
function money(value, label) {
  check(Number.isSafeInteger(value) && value >= 0, label + ' harus berupa rupiah bulat yang valid');
  return value;
}
function date(value) {
  check(
    typeof value === 'string' &&
      /^\d{4}-\d\d-\d\d$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().startsWith(value),
    'Tanggal tidak valid, periksa riwayat HR',
  );
  return value;
}
function month(key) {
  check(typeof key === 'string' && /^[1-9]\d{3}-(0[1-9]|1[012])$/.test(key), 'Pilih bulan YYYY-MM');
  const start = key + '-01';
  const end = new Date(Date.UTC(+key.slice(0, 4), +key.slice(5), 0)).toISOString().slice(0, 10);
  return { start, end };
}
function overlap(job, period) {
  const start = date(job?.start);
  const end = job.end === null ? period.end : date(job.end);
  check(job.end === null || end >= start, 'Akhir kerja sebelum tanggal masuk');
  if (start > period.end || end < period.start) return null;
  return { start: start < period.start ? period.start : start, end: end > period.end ? period.end : end };
}
function tenure(start, end) {
  // Calendar anniversaries use the last available day in shorter months.
  const [y, m, d] = start.split('-').map(Number);
  const [year, month] = end.split('-').map(Number);
  const anchor = (n) => Date.UTC(y, m - 1 + n, Math.min(d, new Date(Date.UTC(y, m + n, 0)).getUTCDate()));
  let months = (year - y) * 12 + month - m;
  if (anchor(months) > Date.parse(end)) months--;
  const days = (Date.parse(end) - anchor(months)) / 86400000;
  return Math.floor(months / 12) + ' tahun ' + (months % 12) + ' bulan ' + days + ' hari';
}
function exact(product, divisor, label) {
  check(
    Number.isSafeInteger(product) && divisor > 0 && Number.isSafeInteger(product / divisor),
    label + ' memerlukan verifikasi pembulatan atau pembagi',
  );
  return money(product / divisor, label);
}
function checkDay(day, ds) {
  check(day?.date === ds, 'Data presensi belum tersedia atau tidak berurutan pada ' + ds);
  check(
    ['kerja', 'cuti', 'izin', 'sakit', 'absen', 'libur', 'tidak terjadwal'].includes(day.kind),
    'Status kalender ' + ds,
  );
  for (const n of [day.present, day.paid])
    check(Number.isFinite(n) && n >= 0 && n <= 1, 'Bobot hadir atau dibayar ' + ds);
  money(day.minutes, 'Menit lembur ' + ds);
  if (day.kind === 'kerja') {
    const stamp = /^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/;
    check(
      day.present > 0 &&
        typeof day.in === 'string' &&
        typeof day.out === 'string' &&
        stamp.test(day.in) &&
        stamp.test(day.out) &&
        day.in.startsWith(ds) &&
        date(day.out.slice(0, 10)) &&
        day.out > day.in &&
        (Date.parse(day.out + 'Z') - Date.parse(day.in + 'Z')) / 60000 >= day.minutes,
      'Konfirmasi tanggal dan jam sif ' + ds,
    );
  } else {
    check(!day.present && !day.minutes && !day.in && !day.out, 'Konflik presensi ' + ds);
    if (day.paid) required(day.approval, 'Persetujuan hari dibayar ' + ds);
  }
}
const types = {
  allowance: 'Tunjangan',
  reward: 'Penghargaan',
  addition: 'Penambahan',
  overtime: 'Lembur',
  absence: 'Absensi',
  fine: 'Denda',
  loan: 'Kasbon',
  correction: 'Koreksi',
  bpjs: 'BPJS',
  tax: 'PPh 21',
};
const deductions = new Set(['absence', 'fine', 'loan', 'correction', 'bpjs', 'tax']);
function compute(person, period) {
  const id = required(person.employeeId, 'ID');
  check(id === person.employeeId, 'ID tidak boleh berisi spasi di tepi');
  required(person.historySource, 'Sumber riwayat kerja');
  check(Array.isArray(person.jobs) && person.jobs.length, 'Riwayat kerja wajib diperiksa HR');
  const segments = person.jobs.map((job) => ({ job, range: overlap(job, period) })).filter((s) => s.range);
  if (!segments.length) {
    check(!person.components?.length, 'Pisahkan rapel dan penyelesaian akhir dari slip reguler');
    return null;
  }
  const row = {
    employeeId: id,
    fullName: required(person.fullName, 'Nama'),
    department: required(person.department, 'Departemen'),
    jobTitle: required(person.jobTitle, 'Jabatan'),
    segments: [],
    lines: [],
    present: 0,
    paid: 0,
    scheduled: 0,
    weight: 0,
    eligible: false,
  };
  const dates = new Map();
  for (const { job, range } of segments) {
    required(job.status, 'Status kerja');
    required(job.source, 'Sumber keputusan HR');
    check(
      job.approved === true &&
        typeof job.bonus === 'boolean' &&
        ['daily', 'monthly'].includes(job.scheme) &&
        date(job.effectiveFrom) <= range.start &&
        date(job.effectiveTo) >= range.end,
      'Konflik aturan efektif',
    );
    const joined = date(job.joined);
    check(joined <= job.start, 'Tanggal masuk tidak cocok');
    const basis = range.start + ' – ' + range.end + ' · ' + job.source;
    row.segments.push({
      ...range,
      joined,
      status: job.status,
      tenure: tenure(joined, range.end),
      source: job.source,
    });
    check(Array.isArray(job.days) && job.days.length, 'Data presensi belum tersedia');
    required(job.attendanceSource, 'Sumber presensi dan kalender');
    let paid = 0,
      minutes = 0,
      ds = range.start;
    for (const day of job.days) {
      check(ds <= range.end && !dates.has(ds), 'Riwayat atau aturan tumpang tindih ' + ds);
      checkDay(day, ds);
      dates.set(ds, day);
      if (!['libur', 'tidak terjadwal'].includes(day.kind)) row.scheduled++;
      paid += day.paid;
      minutes += day.minutes;
      row.present += day.present;
      if (job.bonus) {
        row.eligible = true;
        row.weight += day.present;
      }
      ds = new Date(Date.parse(ds) + 86400000).toISOString().slice(0, 10);
    }
    check(ds > range.end, 'Data presensi belum tersedia pada ' + ds);
    row.paid += paid;
    const rate = money(job.rate, 'Tarif dasar');
    if (job.scheme === 'daily') {
      check(job.numerator == null && job.denominator == null, 'Konflik skema harian dan prorata');
      row.lines.push({
        label: 'Gaji harian',
        basis: paid + ' hari × Rp' + rate + ' · ' + basis,
        amount: money(rate * paid, 'Upah harian'),
      });
    } else {
      const n = money(job.numerator, 'Pembilang prorata'),
        d = money(job.denominator, 'Penyebut prorata');
      check(n <= d, 'Periksa prorata');
      row.lines.push({
        label: 'Gaji pokok',
        basis:
          'Rp' +
          rate +
          ' × ' +
          n +
          '/' +
          d +
          ' · ' +
          required(job.proration, 'Dasar prorata') +
          ' · ' +
          basis,
        amount: exact(rate * n, d, 'Gaji pokok'),
      });
    }
    const ot = money(job.overtimeRate, 'Tarif lembur');
    if (minutes)
      row.lines.push({
        label: types.overtime,
        basis: minutes + ' menit × Rp' + ot + '/jam · ' + basis,
        amount: exact(minutes * ot, 60, 'Lembur'),
      });
  }
  const events = new Set();
  check(Array.isArray(person.components), 'Rincian komponen wajib dikonfirmasi');
  for (const c of person.components) {
    const event = required(c?.event, 'Referensi kejadian');
    check(typeof c.type === 'string', 'Jenis komponen tidak valid');
    check(
      !events.has(event) && Object.hasOwn(types, c.type) && c.type !== 'overtime',
      'Kejadian ganda atau komponen belum disetujui HR ' + event,
    );
    events.add(event);
    const reason = required(c.reason, 'Alasan ' + types[c.type]);
    check(
      !/^tes(t)?$/i.test(reason) &&
        !/^tes(t)?$/i.test(String(c.name || '').trim()) &&
        money(c.amount, types[c.type]) > 0,
      'Tinjau komponen ' + event,
    );
    if (c.type === 'absence') {
      const day = dates.get(c.date);
      check(
        day &&
          !day.paid &&
          !day.present &&
          day.kind === 'absen' &&
          segments.some(
            (s) =>
              s.job.scheme === 'monthly' &&
              s.range.start <= c.date &&
              s.range.end >= c.date &&
              s.job.numerator === s.job.denominator,
          ) &&
          !day.deducted,
        'Potongan absensi ganda atau tidak sah',
      );
      dates.set(c.date, { ...day, deducted: true });
    }
    row.lines.push({
      label: types[c.type],
      basis: event + ' · ' + reason,
      amount: c.amount,
      deduction: deductions.has(c.type),
    });
  }
  return row;
}
function allocate(rows, bonus) {
  const pool = money(money(bonus?.orders, 'Pesanan') * money(bonus.rate, 'Tarif bonus'), 'Dana bonus');
  if (!pool) {
    if (bonus.orders) required(bonus.source, 'Konfirmasi tarif bonus nol');
    check(!bonus.remainder?.length, 'Tidak ada dana untuk sisa pembulatan');
    return { pool };
  }
  required(bonus.source, 'Persetujuan bonus');
  const recipients = rows.filter((r) => r.eligible);
  const total = recipients.reduce((a, r) => a + r.weight, 0);
  check(total > 0, 'Tidak ada penerima atau bobot bonus nol');
  let remainder = pool;
  for (const r of recipients) {
    check(
      Number.isSafeInteger(pool * r.weight * 2) && Number.isSafeInteger(total * 2),
      'Bobot bonus perlu verifikasi',
    );
    const amount = Math.floor((pool * r.weight) / total);
    remainder -= amount;
    r.lines.push({
      label: 'Bonus pesanan',
      basis: pool + ' × ' + r.weight + '/' + total + ' · ' + bonus.source,
      amount,
    });
  }
  const extra = bonus.remainder ?? [];
  check(
    Array.isArray(extra) && new Set(extra).size === extra.length && extra.length === remainder,
    'Tentukan penerima sisa pembulatan ' + remainder + ' rupiah',
  );
  for (const id of extra) {
    const r = recipients.find((r) => r.employeeId === id && r.weight > 0);
    check(r && !Number.isInteger((pool * r.weight) / total), 'Penerima sisa tidak sah');
    r.lines.at(-1).amount++;
    r.lines.at(-1).basis += ' (+1 sisa)';
  }
  return { pool, total, remainder, extra };
}
function run(periodKey, input, ids) {
  const period = month(periodKey);
  required(input?.approval, 'Referensi persetujuan HR dan Finance');
  check(
    Array.isArray(input.people) && input.people.length === ids.length,
    'Rekonsiliasi seluruh ID termasuk Resigned',
  );
  const missing = new Set(ids);
  const rows = [];
  for (const p of input.people) {
    check(missing.delete(p?.employeeId), 'ID salah atau ganda');
    try {
      const row = compute(p, period);
      if (row) rows.push(row);
    } catch (e) {
      e.message = p.employeeId + ' · ' + e.message;
      throw e;
    }
  }
  const bonus = allocate(rows, input.bonus);
  for (const row of rows) {
    const sum = (deduct) =>
      money(
        row.lines.filter((l) => !!l.deduction === deduct).reduce((a, l) => a + l.amount, 0),
        'Total ' + row.employeeId,
      );
    row.gross = sum(false);
    row.deductions = sum(true);
    row.net = money(row.gross - row.deductions, 'Gaji bersih ' + row.employeeId);
    if (!row.net)
      row.zeroReason = required(
        input.people.find((p) => p.employeeId === row.employeeId).zeroReason,
        'Alasan Nihil ' + row.employeeId,
      );
  }
  return {
    period,
    rows,
    bonus,
    total: money(
      rows.reduce((a, r) => a + r.net, 0),
      'Total periode',
    ),
  };
}
function payment(row, confirmations) {
  const paid = confirmations.reduce((a, c) => a + money(c.amount, 'Pembayaran'), 0);
  check(paid <= row.net, 'Pembayaran melebihi gaji bersih');
  return {
    paid,
    balance: row.net - paid,
    status: !row.net ? 'Nihil' : !paid ? 'Belum dibayar' : paid === row.net ? 'Lunas' : 'Dibayar sebagian',
    confirmations,
  };
}
module.exports = { check, required, money, date, month, overlap, run, payment };
