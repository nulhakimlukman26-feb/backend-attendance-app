const { Op } = require('sequelize');
const { z } = require('zod');
const db = require('../../models');
const { tenant } = require('../../middleware/tenant');
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
const ensure = (ok, message) => {
  if (!ok) throw Object.assign(new Error(message), { status: 422, code: 'TRANSFER_INVALID' });
};

async function apply(transfer, transaction) {
  const { employeeId, fromCompanyId, toCompanyId } = transfer;
  const [count] = await db.Employee.update(
    { companyId: toCompanyId },
    {
      where: { id: employeeId, companyId: fromCompanyId },
      transaction,
    },
  );
  ensure(count === 1, 'Penempatan karyawan berubah. Periksa riwayat mutasi.');
  await db.FaceEnrollment.update(
    { companyId: toCompanyId },
    { where: { employeeId, companyId: fromCompanyId }, transaction },
  );
  await db.EmployeePayrollComponent.update(
    { companyId: toCompanyId },
    { where: { employeeId, companyId: fromCompanyId }, transaction },
  );
  await db.User.update(
    { activeCompanyId: toCompanyId },
    { where: { employeeId, role: ['STAFF', 'MANAGER'] }, transaction },
  );
  await transfer.update({ appliedAt: new Date() }, { transaction });
}

exports.applyDue = async () => {
  const rows = await db.EmployeeTransfer.findAll({
    where: { appliedAt: null, effectiveDate: { [Op.lte]: today() } },
  });
  for (const row of rows) {
    await db.sequelize.transaction(async (transaction) => {
      const current = await db.EmployeeTransfer.findByPk(row.id, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (current && !current.appliedAt) await apply(current, transaction);
    });
  }
};
exports.history = async (req, res, next) => {
  try {
    const transfers = await db.EmployeeTransfer.findAll({
      where: {
        employeeId: req.params.id,
        [Op.or]: [{ fromCompanyId: req.companyId }, { toCompanyId: req.companyId }],
      },
      order: [['effectiveDate', 'DESC']],
    });
    res.json({ ok: true, data: { transfers } });
  } catch (e) {
    next(e);
  }
};
exports.create = async (req, res, next) => {
  try {
    if (req.user.restricted) return res.sendStatus(403);
    const { toCompanyId, effectiveDate } = req.body;
    ensure(
      z.string().date().safeParse(effectiveDate).success && effectiveDate >= today(),
      'Mutasi berlaku mulai hari ini atau tanggal mendatang.',
    );
    ensure(
      typeof toCompanyId === 'string' &&
        toCompanyId !== req.companyId &&
        (await db.Company.findByPk(toCompanyId)),
      'Pilih perusahaan tujuan yang berbeda.',
    );
    const employeeId = req.params.id;
    const transfer = await db.sequelize.transaction(async (transaction) => {
      const emp = await db.Employee.findByPk(employeeId, { transaction, lock: transaction.LOCK.UPDATE });
      ensure(emp && emp.companyId === req.companyId, 'Karyawan tidak ditemukan.');
      ensure(
        !(await db.EmployeeTransfer.findOne({
          where: {
            employeeId,
            [Op.or]: [{ appliedAt: null }, { effectiveDate: { [Op.gte]: effectiveDate } }],
          },
          transaction,
        })),
        'Mutasi sudah ada.',
      );
      ensure(
        !(await db.AttendanceRecord.count({
          where: {
            employeeId,
            date: { [Op.gte]: effectiveDate },
            [Op.or]: [{ checkIn: { [Op.ne]: null } }, { checkOut: { [Op.ne]: null } }],
          },
          transaction,
        })),
        'Periksa absensi sejak tanggal efektif.',
      );
      const row = await db.EmployeeTransfer.create(
        { employeeId, fromCompanyId: req.companyId, toCompanyId, effectiveDate, createdBy: req.user.sub },
        { transaction },
      );
      if (effectiveDate === today()) await tenant.run(null, () => apply(row, transaction));
      return row;
    });
    res.status(201).json({ ok: true, data: { transfer } });
  } catch (e) {
    next(e);
  }
};
