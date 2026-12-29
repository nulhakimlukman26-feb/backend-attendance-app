'use strict';
module.exports = {
  async up(q, T) {
    if (!(await q.describeTable('users')).company_restricted)
      await q.addColumn('users', 'company_restricted', {
        type: T.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      });
    if (!(await q.describeTable('app_settings')).leave_policy)
      await q.addColumn('app_settings', 'leave_policy', { type: T.JSON });
    if (!(await q.describeTable('contract_types')).config)
      await q.addColumn('contract_types', 'config', { type: T.JSON });
    const [[employeeId]] = await q.sequelize.query(
      "SELECT CHARACTER_SET_NAME, COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'id'",
    );
    const fk = (table) => ({
      type: T.STRING,
      allowNull: false,
      references: { model: table, key: 'id' },
      onDelete: 'RESTRICT',
    });
    await q.createTable(
      'employee_transfers',
      {
        id: { type: T.STRING, primaryKey: true },
        employee_id: fk('employees'),
        from_company_id: fk('companies'),
        to_company_id: fk('companies'),
        effective_date: { type: T.DATEONLY, allowNull: false },
        applied_at: T.DATE,
        created_by: { type: T.STRING, allowNull: false },
        created_at: T.DATE,
        updated_at: T.DATE,
      },
      { charset: employeeId.CHARACTER_SET_NAME, collate: employeeId.COLLATION_NAME },
    );
    await q.addIndex('employee_transfers', ['employee_id', 'effective_date'], { unique: true });
    await q.addIndex('employee_transfers', ['applied_at', 'effective_date']);
  },
  async down(q) {
    if (Number((await q.sequelize.query('SELECT COUNT(*) AS n FROM employee_transfers'))[0][0].n))
      throw new Error('Riwayat mutasi harus dipertahankan.');
    await q.dropTable('employee_transfers');
    await q.removeColumn('contract_types', 'config');
    await q.removeColumn('app_settings', 'leave_policy');
    await q.removeColumn('users', 'company_restricted');
  },
};
