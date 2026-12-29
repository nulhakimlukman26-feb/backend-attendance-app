const db = require('../../models');
const { z } = require('zod');
const { statusKey } = require('../payroll/payrollRules.mjs');
const defaults = ['KONTRAK', 'TETAP', 'PROBATION', 'FREELANCE'];
const configSchema = z.object({
  color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .optional(),
  notes: z.string().max(4000).optional(),
  targetDays: z.number().int().min(0).max(31).optional(),
  benefits: z.record(z.boolean()).optional(),
});
function view(row) {
  const data = row.toJSON();
  const code = statusKey(data.code || data.name);
  const config = data.config || {};
  const benefits = { ...config.benefits };
  if (code === 'PROBATION') benefits.hasTHR = true;
  return { ...data, ...config, code, benefits, isDefault: defaults.includes(code) };
}
async function find(id) {
  return (
    (await db.ContractType.findByPk(id)) ||
    (await db.ContractType.findAll()).find((row) => view(row).code === id)
  );
}
exports.list = async (req, res, next) => {
  try {
    const rows = await db.ContractType.findAll({ order: [['name', 'ASC']] });
    res.json({ ok: true, data: { contractTypes: rows.map(view) } });
  } catch (e) {
    next(e);
  }
};
function write(create) {
  return async (req, res, next) => {
    try {
      const code = statusKey(create ? req.body.code || req.body.id || req.body.name : req.params.id);
      const row = await find(create ? code : req.params.id);
      if (create && row)
        return res.status(409).json({ ok: false, error: { message: 'Kode tipe kontrak sudah tersedia.' } });
      if (!row && !create && !defaults.includes(code)) return res.sendStatus(404);
      const name = String(req.body.name ?? req.body.label ?? row?.name ?? '').trim();
      const config = configSchema.safeParse({ ...row?.config, ...req.body });
      if (!name || !code || !config.success)
        return res
          .status(422)
          .json({ ok: false, error: { message: 'Periksa kode, nama dan hak tipe kontrak.' } });
      const data = {
        name,
        description: req.body.description,
        durationMonths: req.body.durationMonths,
        isActive: req.body.isActive,
        config: config.data,
      };
      const saved = row
        ? await row.update({ ...data, code: view(row).code })
        : await db.ContractType.create({ ...data, companyId: req.companyId, code });
      res.status(create ? 201 : 200).json({ ok: true, data: { contractType: view(saved) } });
    } catch (e) {
      next(e);
    }
  };
}
exports.create = write(true);
exports.update = write(false);
exports.getOne = async (req, res, next) => {
  try {
    const row = await find(req.params.id);
    if (!row) return res.sendStatus(404);
    res.json({ ok: true, data: { contractType: view(row) } });
  } catch (e) {
    next(e);
  }
};
exports.remove = async (req, res, next) => {
  try {
    const row = await find(req.params.id);
    if (!row) return res.sendStatus(404);
    if (view(row).isDefault) return res.sendStatus(409);
    await row.destroy();
    res.json({ ok: true, data: { message: 'Deleted' } });
  } catch (e) {
    next(e);
  }
};
