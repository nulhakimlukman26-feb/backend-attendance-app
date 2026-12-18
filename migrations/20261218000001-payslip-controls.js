'use strict';
module.exports = {
  async up(q, S) {
    await q.addColumn('app_settings', 'payroll_policy', { type: S.JSON, allowNull: true });
    await q.addColumn('app_settings', 'bonus_per_order', { type: S.INTEGER, allowNull: true });
    await q.addColumn('app_settings', 'reward_medal_bonus', { type: S.INTEGER, allowNull: true });
    await q.addColumn('employees', 'probation_pkwtt', {
      type: S.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    });
    await q.createTable('payroll_actions', {
      id: { type: S.BIGINT, primaryKey: true, autoIncrement: true },
      company_id: { type: S.STRING, allowNull: false },
      period_key: { type: S.STRING(191), allowNull: false },
      archive_id: S.STRING,
      actor_id: { type: S.STRING, allowNull: false },
      kind: { type: S.STRING(20), allowNull: false },
      detail: { type: S.JSON, allowNull: false },
      created_at: { type: S.DATE, allowNull: false },
    });
    await q.addIndex('payroll_actions', ['company_id', 'period_key']);
  },
  async down(q) {
    const [rows] = await q.sequelize.query('SELECT id FROM payroll_actions LIMIT 1');
    if (rows.length) throw new Error('Riwayat payroll harus dipertahankan.');
    await q.dropTable('payroll_actions');
    await q.removeColumn('employees', 'probation_pkwtt');
    for (const field of ['payroll_policy', 'bonus_per_order', 'reward_medal_bonus'])
      await q.removeColumn('app_settings', field);
  },
};
