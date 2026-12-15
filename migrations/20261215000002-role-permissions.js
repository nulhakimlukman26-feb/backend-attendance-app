const roles = ['ADMIN', 'HR', 'MANAGER', 'STAFF'];
module.exports = {
  async up(q, D) {
    await q.changeColumn('users', 'role', { type: D.ENUM(...roles, 'SUPER_ADMIN'), defaultValue: 'STAFF' });
    if (!(await q.showAllTables()).includes('role_permissions'))
      await q.createTable('role_permissions', {
        role: { type: D.STRING(32), primaryKey: true },
        permissions: { type: D.JSON, allowNull: false },
        updated_by: { type: D.STRING, allowNull: false },
        revision: { type: D.INTEGER, allowNull: false },
        created_at: { type: D.DATE, allowNull: false },
        updated_at: { type: D.DATE, allowNull: false },
      });
  },
  async down(q, D) {
    const [rows] = await q.sequelize.query(
      "SELECT 1 FROM users WHERE role='SUPER_ADMIN' UNION ALL SELECT 1 FROM role_permissions LIMIT 1",
    );
    if (rows.length) throw new Error('Reconcile Super Admin accounts and saved permissions before rollback');
    await q.changeColumn('users', 'role', { type: D.ENUM(...roles), defaultValue: 'STAFF' });
    await q.dropTable('role_permissions');
  },
};
