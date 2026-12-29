const db = require('../../models');
const { z } = require('zod');

exports.list = async (req, res, next) => {
  try {
    const where = { companyId: req.companyId };
    if (req.user.self) {
      if (!req.user.employeeId) return res.sendStatus(403);
      where.employeeId = req.user.employeeId;
    }
    const cards = await db.EmployeeCard.findAll({ where });
    res.json({ ok: true, data: { cards } });
  } catch (e) {
    next(e);
  }
};

exports.upsert = async (req, res, next) => {
  try {
    const { employeeId, empName } = req.body;
    const number = z.number().int().min(0).max(10000);
    const parsed = z
      .object({ yellow: number.optional(), red: number.optional(), note: z.string().max(2000).optional() })
      .safeParse(req.body);
    if (!parsed.success || !(employeeId || empName)) return res.sendStatus(422);
    const companyId = req.companyId;
    const card = await db.sequelize.transaction(async (transaction) => {
      const people = await db.Employee.findAll({
        where: { companyId, ...(employeeId ? { id: employeeId } : { fullName: empName }) },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      const person = people[0];
      if (people.length !== 1 || (empName && person.fullName !== empName))
        throw Object.assign(new Error('Periksa identitas karyawan.'), { status: 422 });
      const [row] = await db.EmployeeCard.findOrCreate({
        where: { companyId, empName: person.fullName },
        transaction,
      });
      if (row.employeeId && row.employeeId !== person.id)
        throw Object.assign(new Error('Periksa kartu dengan nama yang sama.'), { status: 409 });
      return row.update({ ...parsed.data, employeeId: person.id, isUserTouched: true }, { transaction });
    });
    res.json({ ok: true, data: { card } });
  } catch (e) {
    next(e);
  }
};

exports.remove = async (req, res, next) => {
  try {
    const row = await db.EmployeeCard.findByPk(req.params.id);
    if (!row) return res.sendStatus(404);
    await row.destroy();
    res.json({ ok: true, data: { message: 'Deleted' } });
  } catch (e) {
    next(e);
  }
};
