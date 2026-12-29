const { AsyncLocalStorage } = require('node:async_hooks');
const { Op } = require('sequelize');
const tenant = new AsyncLocalStorage();

// Cover lookups by opaque row ID as well as lists and bulk mutations.
function installTenantFilters(models) {
  for (const model of Object.values(models)) {
    if (!model.rawAttributes?.companyId) continue;
    const filter = (options) => {
      const companyId = tenant.getStore();
      if (companyId)
        options.where = {
          [Op.and]: [options.where || {}, { [model.rawAttributes.companyId.field]: companyId }],
        };
    };
    const check = (row) => {
      const companyId = tenant.getStore();
      if (companyId && row.companyId !== companyId)
        throw Object.assign(new Error('Perusahaan tidak sesuai sesi'), { status: 403 });
    };
    for (const hook of ['beforeFind', 'beforeCount', 'beforeBulkDestroy', 'beforeBulkUpdate'])
      model.addHook(hook, filter);
    model.beforeSave(check);
    model.beforeUpsert(check);
    model.beforeBulkCreate((rows) => rows.forEach(check));
  }
}
module.exports = { tenant, installTenantFilters };
