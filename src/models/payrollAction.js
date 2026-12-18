module.exports = (sequelize, S) =>
  sequelize.define(
    'PayrollAction',
    {
      id: { type: S.BIGINT, primaryKey: true, autoIncrement: true },
      companyId: { type: S.STRING, allowNull: false },
      periodKey: { type: S.STRING(191), allowNull: false },
      archiveId: S.STRING,
      actorId: { type: S.STRING, allowNull: false },
      kind: { type: S.STRING(20), allowNull: false },
      detail: { type: S.JSON, allowNull: false },
    },
    { tableName: 'payroll_actions', underscored: true, updatedAt: false },
  );
