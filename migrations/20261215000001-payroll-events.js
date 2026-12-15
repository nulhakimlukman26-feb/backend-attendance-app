module.exports = {
  async up(q, D) {
    await q.createTable('payroll_events', {
      id: { type: D.INTEGER, primaryKey: true, autoIncrement: true },
      company_id: { type: D.STRING, allowNull: false },
      period_key: { type: D.STRING(7), allowNull: false },
      kind: { type: D.STRING(20), allowNull: false },
      actor: { type: D.STRING, allowNull: false },
      token: { type: D.STRING(64), allowNull: false, unique: true },
      payload: { type: D.JSON, allowNull: false },
      issued_at: { type: D.DATE, allowNull: false },
    });
    await q.addIndex('payroll_events', ['company_id', 'period_key', 'id']);
  },
  async down(q) {
    const [rows] = await q.sequelize.query('SELECT id FROM payroll_events LIMIT 1');
    if (rows.length) throw new Error('Ledger berisi bukti payroll. Rollback diblokir.');
    await q.dropTable('payroll_events');
  },
};
