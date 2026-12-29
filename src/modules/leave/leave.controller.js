const { getStaffReadScope } = require('../../utils/staffReadScope');
const db = require('../../models');
const { uploadToR2 } = require('../../utils/r2Upload');

const VALID_TYPES = new Set(['CUTI', 'SAKIT', 'IZIN']);
const VALID_STATUSES = new Set(['APPROVED', 'PENDING', 'REJECTED']);

exports.list = async (req, res, next) => {
  try {
    const { companyId, employeeId } = await getStaffReadScope(
      req,
      req.query.companyId || req.user.companyId,
      req.query.employeeId,
    );
    const where = {};
    if (companyId) where.companyId = companyId;
    if (employeeId) where.employeeId = employeeId;
    if (req.query.type) where.type = req.query.type;
    if (req.query.status) where.status = req.query.status;
    const leaves = await db.LeaveRecord.findAll({
      where,
      order: [
        ['createdAt', 'DESC'],
        ['startDate', 'DESC'],
      ],
    });
    res.json({ ok: true, data: { leaves } });
  } catch (error) {
    next(error);
  }
};

const { annualBalance, countWorkdays, jakartaToday } = require('../payroll/attendancePolicy.mjs');
const { z } = require('zod');
function check(ok, message, status = 422) {
  if (!ok) throw Object.assign(new Error(message), { status, code: 'LEAVE_INVALID' });
}

async function balance(companyId, employee, date, transaction, except) {
  const settings = (await db.AppSetting.findOne({ where: { companyId }, transaction })) || {};
  const leaves = await db.LeaveRecord.findAll({
    where: { companyId, employeeId: employee.id },
    transaction,
    ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}),
  });
  const others = leaves.filter((l) => l.id !== except);
  return { settings, others, ...annualBalance(employee, settings, others, date) };
}

async function save(req, id) {
  const companyId = req.companyId;
  check(!req.body.companyId || req.body.companyId === companyId, 'Perusahaan tidak sesuai.', 403);
  const fields = z.object({
    type: z.enum([...VALID_TYPES]),
    startDate: z.string().date(),
    endDate: z.string().date(),
    paidType: z.enum(['PAID', 'UNPAID']).optional(),
    reason: z.string().nullish(),
    status: z.enum([...VALID_STATUSES]).optional(),
  });
  return db.sequelize.transaction(async (transaction) => {
    const options = { transaction, lock: transaction.LOCK.UPDATE };
    const original = id ? await db.LeaveRecord.findByPk(id, { transaction }) : null;
    check(!id || original, 'Pengajuan tidak ditemukan.', 404);
    const employeeId = original?.employeeId || (req.user.self ? req.user.employeeId : req.body.employeeId);
    check(
      employeeId && (!req.user.self || !req.body.employeeId || employeeId === req.body.employeeId),
      'Karyawan tidak sesuai akun.',
      403,
    );
    const employee = await db.Employee.findByPk(employeeId, options);
    check(employee, 'Karyawan tidak ditemukan.', 404);
    const row = id && (await db.LeaveRecord.findByPk(id, options));
    check(!id || row, 'Pengajuan tidak ditemukan.', 404);
    const parsed = fields.safeParse({ ...row?.toJSON(), ...req.body });
    check(parsed.success, 'Jenis, status atau tanggal pengajuan tidak valid.');
    const data = parsed.data;
    data.status = req.user.self ? 'PENDING' : data.status || 'PENDING';
    if (req.user.self) data.paidType = 'PAID';
    const { startDate: start, endDate: end } = data;
    check(end >= start, 'Tanggal selesai harus sama atau setelah tanggal mulai.');
    data.totalDays = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
    if (data.type === 'CUTI' && data.status !== 'REJECTED') {
      const q = await balance(companyId, employee, start, transaction, id);
      check(
        start.slice(0, 4) === end.slice(0, 4) && end < q.end,
        'Pisahkan cuti untuk setiap tahun dan siklus kuota.',
      );
      check(q.eligible, 'Masa kerja belum memenuhi syarat cuti.');
      data.totalDays = countWorkdays(start, end, q.settings);
      check(data.totalDays > 0, 'Pilih sedikitnya satu hari kerja.');
      check(
        data.totalDays <= q.available,
        'Pengajuan melebihi sisa kuota setelah cuti yang menunggu persetujuan.',
      );
      check(
        !q.others.some((l) => l.status !== 'REJECTED' && l.startDate <= end && l.endDate >= start),
        'Tanggal bertumpang tindih dengan pengajuan lain.',
      );
    }
    if (req.file) {
      data.attachment = await uploadToR2(
        req.file.buffer,
        'leave/' + companyId + '/' + Date.now() + '-' + req.file.originalname,
        req.file.mimetype,
      );
      check(data.attachment, 'Penyimpanan lampiran belum tersedia.', 503);
    }
    if (row) return row.update(data, { transaction });
    return db.LeaveRecord.create(
      { ...data, companyId, employeeId, employeeName: employee.fullName },
      { transaction },
    );
  });
}
exports.create = async (req, res, next) => {
  try {
    res.status(201).json({ ok: true, data: { leave: await save(req) } });
  } catch (e) {
    next(e);
  }
};
exports.update = async (req, res, next) => {
  try {
    res.json({ ok: true, data: { leave: await save(req, req.params.id) } });
  } catch (e) {
    next(e);
  }
};
exports.remove = async (req, res, next) => {
  try {
    const removed = await db.LeaveRecord.destroy({ where: { id: req.params.id, companyId: req.companyId } });
    check(removed, 'Pengajuan tidak ditemukan.', 404);
    res.json({ ok: true, data: { message: 'Deleted' } });
  } catch (e) {
    next(e);
  }
};
exports.quota = async (req, res, next) => {
  try {
    const employee = await db.Employee.findByPk(req.params.employeeId);
    check(employee, 'Karyawan tidak ditemukan.', 404);
    const today = jakartaToday();
    const date =
      req.query.date ||
      (req.query.year && req.query.year !== today.slice(0, 4) ? req.query.year + '-12-31' : today);
    check(z.string().date().safeParse(date).success, 'Tanggal tidak valid.');
    const { settings, others, ...data } = await balance(req.companyId, employee, date);
    res.json({ ok: true, data });
  } catch (e) {
    next(e);
  }
};

exports.summary = async (req, res, next) => {
  try {
    const { employeeId } = req.params;
    const companyId = req.query.companyId || req.user.companyId;
    const where = { companyId, employeeId };
    if (req.query.periodKey) {
      // filter by month if needed: check startDate prefix
      const ym = req.query.periodKey; // YYYY-MM
      where.startDate = { [db.Sequelize.Op.like]: `${ym}%` };
    }
    const leaves = await db.LeaveRecord.findAll({ where });
    const summary = {
      total: leaves.length,
      byType: { CUTI: 0, SAKIT: 0, IZIN: 0 },
      byStatus: { APPROVED: 0, PENDING: 0, REJECTED: 0 },
      totalDays: leaves.reduce((s, l) => s + (l.totalDays || 0), 0),
    };
    for (const l of leaves) {
      summary.byType[l.type] = (summary.byType[l.type] || 0) + 1;
      summary.byStatus[l.status] = (summary.byStatus[l.status] || 0) + 1;
    }
    res.json({ ok: true, data: { summary, leaves } });
  } catch (e) {
    next(e);
  }
};

exports.adjustQuota = async (req, res, next) => {
  try {
    const { employeeId } = req.params;
    const parsed = z
      .object({
        customQuota: z.number().int().min(0).max(366),
        adjustment: z.number().int().min(-366).max(366),
        notes: z.string().max(2000),
      })
      .safeParse(req.body);
    check(req.body.reset === true || parsed.success, 'Periksa jatah dan penyesuaian cuti.');
    await db.sequelize.transaction(async (transaction) => {
      const lock = transaction.LOCK.UPDATE;
      check(await db.Employee.findByPk(employeeId, { transaction, lock }), 'Karyawan tidak ditemukan.', 404);
      const settings = await db.AppSetting.findOne({
        where: { companyId: req.companyId },
        transaction,
        lock,
      });
      check(settings, 'Simpan pengaturan perusahaan lebih dulu.');
      const policy = settings.leavePolicy || {};
      const overrides = { ...policy.overrides };
      if (req.body.reset === true) delete overrides[employeeId];
      else
        overrides[employeeId] = {
          ...parsed.data,
          updatedBy: req.user.sub,
          updatedAt: new Date().toISOString(),
        };
      await settings.update({ leavePolicy: { ...policy, overrides } }, { transaction });
    });
    res.json({ ok: true, data: { employeeId } });
  } catch (e) {
    next(e);
  }
};
