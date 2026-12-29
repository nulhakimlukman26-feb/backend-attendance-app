const db = require('../../models');
const { randomUUID, createHash } = require('node:crypto');
const { z } = require('zod');
const { computePay, allocateBonus, statusKey, rupiahNumber } = require('./payrollRules.mjs');
const { calcDay } = require('../../utils/attendanceCalc');

const id = z.string().trim().min(1).max(191);
const month = z.string().regex(/^\d{4}-(0[1-9]|1[012])$/);
const count = z.number().int().nonnegative().safe();
const draft = z.object({
  manualAdjustments: z
    .array(
      z.object({
        id,
        name: id,
        type: z.enum(['ADDITION', 'DEDUCTION', 'MINUS_ADJUSTMENT']),
        amount: count.positive(),
        note: z.string().max(1000).optional(),
      }),
    )
    .default([]),
  payrollNote: z.string().max(4000).default(''),
});
const clocks = z
  .string()
  .regex(/^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/)
  .nullable();
const source = z.object({
  days: z
    .array(
      z.object({
        date: z.string().date(),
        checkIn: clocks,
        checkOut: clocks,
        lateMinutes: count.max(1440),
        value: z.number().min(0).max(3),
      }),
    )
    .min(1)
    .max(31),
  benefits: z.record(z.boolean()),
  targetDays: count,
  red: count,
  yellow: count,
  rewardCount: count,
  errorDeduction: count,
  roster: z.array(z.object({ id, days: z.number().positive().max(93) })),
});
function check(ok, message, status = 422) {
  if (!ok) throw Object.assign(new Error(message), { status, code: 'PAYROLL_VALIDATION' });
}
const handler = (fn) => async (req, res, next) => {
  try {
    const companyId = req.user.companyId;
    check(
      companyId &&
        [req.body?.companyId, req.query.companyId, req.headers['x-company-id']].every(
          (c) => !c || c === companyId,
        ),
      'Perusahaan tidak sesuai sesi.',
      403,
    );
    const data = await fn(req, companyId);
    res.json({ ok: true, data });
  } catch (e) {
    if (e instanceof z.ZodError)
      return res
        .status(400)
        .json({
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Periksa data payroll • ' + e.issues[0].path.join('.'),
          },
        });
    next(e);
  }
};

async function periodState(where, transaction) {
  const actions = await db.PayrollAction.findAll({
    where: { ...where, kind: ['orders', 'payment', 'cancel'] },
    transaction,
    order: [['id', 'DESC']],
    raw: true,
  });
  const rows = await db.PayslipArchive.findAll({ where, transaction, order: [['archivedAt', 'DESC']] });
  const cancelled = new Set(actions.filter((a) => a.kind === 'cancel').map((a) => a.archiveId));
  const payments = new Map(actions.filter((a) => a.kind === 'payment').map((a) => [a.archiveId, a.detail]));
  const archives = rows
    .filter((a) => !cancelled.has(a.id))
    .map((a) => ({ ...a.toJSON(), payment: payments.get(a.id) || null }));
  return { archives, orders: actions.find((a) => a.kind === 'orders') || null };
}

// Every state transition takes the same company lock before reading any payroll state.
function write(fn) {
  return handler((req, companyId) =>
    db.sequelize.transaction(async (transaction) => {
      const company = await db.Company.findByPk(companyId, { transaction, lock: transaction.LOCK.UPDATE });
      check(company, 'Perusahaan tidak ditemukan.', 404);
      const periodKey = month.parse(req.body.periodKey);
      const where = { companyId, periodKey };
      const state = await periodState(where, transaction);
      const record = (kind, detail, archiveId = null) =>
        db.PayrollAction.create(
          {
            ...where,
            actorId: req.user.sub,
            kind,
            archiveId,
            detail,
          },
          { transaction },
        );
      return fn(req, { where, transaction, record, company, ...state });
    }),
  );
}

exports.getOrders = handler(async (req, companyId) => {
  const { orders, archives } = await periodState({ companyId, periodKey: month.parse(req.query.periodKey) });
  const bonus = archives.find((a) => a.payload?.bonus)?.payload.bonus;
  return { count: orders?.detail.count ?? bonus?.orders ?? 0, rate: bonus?.rate, locked: !!archives.length };
});

exports.setOrders = write(async (req, { archives, record }) => {
  check(!archives.length, 'Pesanan terkunci karena sudah ada slip final.', 409);
  return { orders: await record('orders', { count: count.max(100000000).parse(req.body.count) }) };
});

async function editable(req, { where, transaction, archives }) {
  const employeeId = id.parse(req.body.employeeId);
  check(!archives.some((a) => a.employeeId === employeeId), 'Slip final terkunci.', 409);
  const employee = await db.Employee.findOne({
    where: { id: employeeId, companyId: where.companyId },
    include: [{ model: db.EmployeePayrollComponent, as: 'payrollComponents' }],
    transaction,
  });
  check(employee && employee.id === employeeId, 'ID karyawan tidak ditemukan.', 404);
  const placement = await db.EmployeeTransfer.findOne({
    where:{employeeId,toCompanyId:where.companyId,appliedAt:{[db.Sequelize.Op.ne]:null}},
    order:[['effectiveDate','DESC']],transaction,
  });
  check(!placement || where.periodKey >= placement.effectiveDate.slice(0,7), 'Periode mendahului tanggal mutasi.');
  return {...employee.toJSON(), placementStart:placement?.effectiveDate};
}

exports.createSnapshot = write(async (req, state) => {
  const employee = await editable(req, state);
  const payload = draft.parse(req.body.payload);
  const where = { ...state.where, employeeId: employee.id };
  const options = { transaction: state.transaction };
  let snapshot = await db.PayrollSnapshot.findOne({ where, ...options });
  const created = !snapshot;
  if (created) snapshot = await db.PayrollSnapshot.create({ ...where, payload }, options);
  else await snapshot.update({ payload }, options);
  return { snapshot, created };
});

// Adjacent calendar days contribute only to Monday–Sunday warnings, never to this month's pay.
async function adjacentDays(companyId, periodKey, employeeId, transaction) {
  const start = new Date(periodKey + '-01');
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  const dates = [];
  while (start.getUTCDay() !== 1) {
    start.setUTCDate(start.getUTCDate() - 1);
    dates.push(start.toISOString().slice(0, 10));
  }
  while (end.getUTCDay() !== 0) {
    end.setUTCDate(end.getUTCDate() + 1);
    dates.push(end.toISOString().slice(0, 10));
  }
  if (!dates.length) return [];
  const where = { companyId, date: dates };
  if (employeeId) where.employeeId = employeeId;
  const rows = await db.AttendanceRecord.findAll({
    where,
    attributes: ['employeeId', 'date', 'checkIn', 'checkOut'],
    order: [['updatedAt', 'ASC']],
    raw: true,
    transaction,
  });
  return [...new Map(rows.map((r) => [r.employeeId + '|' + r.date, r])).values()];
}

exports.listSnapshots = handler(async (req, companyId) => {
  const where = { companyId };
  if (req.query.periodKey && req.query.periodKey !== 'ALL')
    where.periodKey = month.parse(req.query.periodKey);
  return {
    snapshots: await db.PayrollSnapshot.findAll({ where }),
    adjacent: where.periodKey ? await adjacentDays(companyId, where.periodKey) : [],
  };
});
exports.getSnapshot = handler(async (req, companyId) => {
  const snapshot = await db.PayrollSnapshot.findOne({ where: { companyId, ...req.params } });
  check(snapshot, 'Draf tidak ditemukan.', 404);
  return { snapshot };
});

exports.archivePayslip = write(async (req, state) => {
  const employee = await editable(req, state);
  const { where, transaction, archives, record, orders } = state;
  const { periodKey, companyId } = where;
  const input = source.parse(req.body.input);
  const contract = (await db.ContractType.findAll({where:{companyId},transaction})).find(
    row => statusKey(row.code || row.name) === statusKey(employee.employmentStatus)
  );
  if (contract?.config?.benefits) {
    check(Object.entries(contract.config.benefits).every(([key,value])=>key==='hasTHR' || input.benefits[key] === value),
      'Hak kontrak telah berubah. Muat ulang payroll.',409);
  }
  check(
    new Set(input.days.map((d) => d.date)).size === input.days.length &&
      input.days.every((d) => d.date.startsWith(periodKey + '-')),
    'Tanggal absensi ganda atau di luar periode.',
  );
  const settings = (await db.AppSetting.findOne({ where: { companyId }, transaction }))?.toJSON() || {};
  for (const day of input.days) {
    check(!employee.placementStart || !(day.checkIn || day.checkOut) || day.date >= employee.placementStart, 'Jam absensi sebelum tanggal mutasi.');
    const {lateMinutes:late, value, review} = calcDay(day, settings, employee);
    check(!review && day.value === value,'Kehadiran perlu verifikasi. Periksa jam masuk dan pulang.');
    check(day.lateMinutes === late, 'Menit telat tidak sesuai jam masuk. Muat ulang rekap.');
    check(
      day.value === 0 || day.checkIn || day.checkOut,
      'Hari hadir memerlukan bukti waktu masuk atau keluar.',
    );
  }
  // Recheck both directions so a missing or changed day cannot be finalized from a stale browser.
  const persisted = await db.AttendanceRecord.findAll({
    where:{companyId,employeeId:employee.id,date:{[db.Sequelize.Op.between]:[
      periodKey+'-01',new Date(Date.UTC(+periodKey.slice(0,4),+periodKey.slice(-2),0)).toISOString().slice(0,10)
    ]}},transaction,lock:transaction.LOCK.UPDATE,
  });
  const clocksByDate = rows => rows.filter(d=>d.checkIn || d.checkOut)
    .map(d=>[d.date,d.checkIn || null,d.checkOut || null]).sort(([a],[b])=>a.localeCompare(b));
  check(JSON.stringify(clocksByDate(input.days))===JSON.stringify(clocksByDate(persisted)),
    'Jam absensi berbeda dari data tersimpan. Muat ulang sebelum finalisasi.',409);
  const saved = await db.PayrollSnapshot.findOne({
    where: { ...where, employeeId: employee.id },
    transaction,
  });
  const edits = draft.parse(saved?.payload || {});
  check(
    JSON.stringify(edits) === JSON.stringify(draft.parse(req.body.payload)),
    'Draf berubah. Muat ulang.',
    409,
  );
  const rate = archives.find((a) => a.payload?.bonus)?.payload.bonus.rate ?? settings.bonusPerOrder ?? 60;
  const quantity = orders?.detail.count ?? archives.find((a) => a.payload?.bonus)?.payload.bonus.orders ?? 0;
  const roster = input.roster.sort((a, b) => a.id.localeCompare(b.id));
  check(new Set(roster.map((r) => r.id)).size === roster.length, 'Penerima bonus ganda.');
  const allowed = settings.payrollPolicy?.bonusStatuses;
  check(
    input.days.some((d) => d.checkIn || d.checkOut),
    'Belum ada jam absensi. Periksa sumber sebelum finalisasi.',
  );
  if (quantity && roster.length) {
    const recipients = await db.Employee.findAll({
      where: { companyId, id: roster.map((r) => r.id) },
      transaction,
    });
    check(
      recipients.length === roster.length &&
        recipients.every(
          (e) =>
            !['RESIGNED', 'DRAFT'].includes(statusKey(e.employmentStatus)) &&
            !['draft', 'nonaktif', 'resigned'].includes(String(e.employeeStatus).toLowerCase()) &&
            (!allowed || allowed.includes(statusKey(e.employmentStatus))),
        ),
      'Periksa penerima bonus.',
    );
  }
  const rosterHash = createHash('sha256').update(JSON.stringify(roster)).digest('hex');
  check(
    !quantity || archives.every((a) => !a.payload.rosterHash || a.payload.rosterHash === rosterHash),
    'Pembagian bonus sudah terkunci. Periksa perubahan kehadiran.',
    409,
  );
  const end = new Date(Date.UTC(+periodKey.slice(0, 4), +periodKey.slice(-2), 0)).toISOString().slice(0, 10);
  const pay = computePay(
    employee,
    settings,
    input,
    allocateBonus(roster, quantity, rate),
    edits.manualAdjustments,
    edits.payrollNote,
    end,
    await adjacentDays(companyId, periodKey, employee.id, transaction),
  );
  if (req.body.payload.bonus)
    check(
      req.body.payload.bonus.orders === quantity && req.body.payload.bonus.rate === rate,
      'Pesanan atau tarif berubah. Muat ulang.',
      409,
    );
  check(
    !pay.bonus.eligible || pay.bonus.days === Math.min(pay.daysPresent, pay.targetDays),
    'Rasio bonus tidak sesuai rekap.',
  );
  check(!pay.issues.length, pay.issues.join(' '));
  check(!pay.overLimit, 'Potongan melebihi 50% penghasilan.');
  check(
    Number.isSafeInteger(pay.takeHomePay) &&
      pay.takeHomePay >= 0 &&
      pay.takeHomePay === req.body.payload.takeHomePay,
    'Nominal tidak sesuai. Muat ulang dan periksa slip.',
    409,
  );
  const archiveId = randomUUID();
  const version =
    (await db.PayslipArchive.count({ where: { ...where, employeeId: employee.id }, transaction })) + 1;
  const slipNumber =
    'SLIP/' + periodKey.replace('-', '/') + '/' + employee.id + (version > 1 ? '/V' + version : '');
  const payload = {
    ...pay,
    slipNumber,
    rosterHash,
    companyAddress: state.company.address || settings.companyAddress?.trim(),
    companyName: state.company.name,
    companyLogo: state.company.logo || settings.companyLogo,
    companyEmail: state.company.email || settings.companyEmail,
    companyPhone: state.company.phone || settings.companyPhone?.trim(),
  };
  const archive = await db.PayslipArchive.create(
    {
      ...where,
      id: archiveId,
      employeeId: employee.id,
      fullName: employee.fullName,
      department: employee.department,
      jobTitle: employee.jobTitle,
      periodLabel: req.body.periodLabel || periodKey,
      payload,
      archivedAt: new Date(),
    },
    { transaction },
  );
  await record('final', { slipNumber, orderAction: orders?.id, roster, days: input.days }, archiveId);
  return { archive, created: true };
});

exports.listArchives = handler(async (req, companyId) => {
  const where = { companyId };
  if (req.query.periodKey && req.query.periodKey !== 'ALL')
    where.periodKey = month.parse(req.query.periodKey);
  const admin = ['ADMIN', 'HR'].includes(req.user.role);
  let employeeId = req.query.employeeId;
  if (!admin) {
    const user = await db.User.findByPk(req.user.sub, { attributes: ['employeeId'] });
    check(user?.employeeId && (!employeeId || user.employeeId === employeeId), 'Akses slip ditolak.', 403);
    employeeId = user.employeeId;
  }
  const { archives, orders } = await periodState(where);
  const visibleArchives = archives.filter((a) => !employeeId || a.employeeId === employeeId);
  const needsCompanyContact = (archive) =>
    !archive.payload?.companyAddress?.trim() || !archive.payload?.companyPhone?.trim();
  let companyContact;
  if (visibleArchives.some(needsCompanyContact)) {
    const [settings, company] = await Promise.all([
      db.AppSetting.findOne({ where: { companyId }, attributes: ['companyAddress', 'companyPhone'] }),
      db.Company.findByPk(companyId, { attributes: ['address', 'phone'] }),
    ]);
    companyContact = {
      address: settings?.companyAddress?.trim() || company?.address,
      phone: settings?.companyPhone?.trim() || company?.phone,
    };
  }
  return {
    archives: visibleArchives.map((archive) =>
      needsCompanyContact(archive) ? { ...archive, companyContact } : archive,
    ),
    orders: admin && where.periodKey ? orders : null,
  };
});

exports.payment = write(async (req, { archives, record }) => {
  const archive = archives.find((a) => a.id === req.params.id);
  check(archive && !archive.payment, 'Slip tidak aktif atau sudah dibayar.', 409);
  check(rupiahNumber(archive.payload?.takeHomePay) > 0, 'Periksa nominal arsip sebelum konfirmasi transfer.');
  const detail = z.object({ bank: id, transferDate: z.string().date() }).parse(req.body);
  check(
    detail.transferDate <= new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' }),
    'Tanggal transfer belum terjadi.',
  );
  await record('payment', detail, archive.id);
  return { payment: detail };
});
exports.cancel = write(async (req, { archives, record }) => {
  const archive = archives.find((a) => a.id === req.params.id);
  check(archive, 'Arsip tidak aktif.', 409);
  const reason = z.string().trim().min(1).max(1000).parse(req.body.reason);
  await record('cancel', { reason }, archive.id);
  return { cancelled: true };
});

// Preview using the stored clock records. The web draft can additionally include
// HR's attendance overrides, manual cards and company-wide bonus roster.
exports.calculate = handler(async (req, companyId) => {
  const periodKey = month.parse(req.body.periodKey?.replace(/^DAY_(\d{4}-\d{2})-\d{2}$/, '$1'));
  const employeeId = id.parse(req.body.employeeId);
  const employee = await db.Employee.findOne({
    where: { companyId, id: employeeId },
    include: [{ model: db.EmployeePayrollComponent, as: 'payrollComponents' }],
  });
  check(employee, 'Karyawan tidak ditemukan.', 404);
  const period = await db.AttendancePeriod.findOne({ where: { companyId, key: periodKey } });
  check(period, 'Periode tidak ditemukan.', 404);
  const settings = (await db.AppSetting.findOne({ where: { companyId } }))?.toJSON() || {};
  const records = await db.AttendanceRecord.findAll({
    where: { companyId, periodId: period.id, employeeId },
    raw: true,
  });
  const details = records.map((r) => ({ ...r, ...calcDay(r, settings, employee) }));
  const days = details.map((d) => ({
    date: d.date,
    checkIn: d.checkIn,
    checkOut: d.checkOut,
    lateMinutes: d.lateMinutes,
    value: d.value,
  }));
  const heavy = days.filter((d) => d.lateMinutes > (settings.latePenaltyMaxMinutes ?? 30)).length;
  const threshold = settings.yellowToRedThreshold || 4;
  const input = {
    days,
    benefits: {},
    yellow: heavy % threshold,
    red: Math.floor(heavy / threshold),
    rewardCount: 0,
    errorDeduction: 0,
    targetDays: days.length,
  };
  const edits = draft.parse(req.body);
  const pay = computePay(
    employee.toJSON(),
    settings,
    input,
    allocateBonus([], 0, 0),
    edits.manualAdjustments,
    edits.payrollNote,
    new Date(Date.UTC(+periodKey.slice(0, 4), +periodKey.slice(-2), 0)).toISOString().slice(0, 10),
    await adjacentDays(companyId, periodKey, employeeId),
  );
  return {
    payroll: {
      ...pay,
      details,
      net: pay.takeHomePay,
      gross: pay.totalIncome,
      deductions: pay.totalDeductions,
      lateDeduction: pay.latePenalty,
    },
  };
});
