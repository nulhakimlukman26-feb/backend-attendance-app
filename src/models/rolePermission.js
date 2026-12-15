module.exports = (sequelize, D) =>
  sequelize.define(
    'RolePermission',
    {
      role: { type: D.STRING(32), primaryKey: true },
      permissions: { type: D.JSON, allowNull: false },
      updatedBy: { type: D.STRING, allowNull: false },
      revision: { type: D.INTEGER, allowNull: false },
    },
    { tableName: 'role_permissions', underscored: true },
  );
