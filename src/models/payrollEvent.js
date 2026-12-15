module.exports = (sequelize, D) =>
  sequelize.define(
    'PayrollEvent',
    {
      id: { type: D.INTEGER, primaryKey: true, autoIncrement: true },
      companyId: { type: D.STRING, allowNull: false },
      periodKey: { type: D.STRING(7), allowNull: false },
      kind: { type: D.STRING(20), allowNull: false },
      actor: { type: D.STRING, allowNull: false },
      token: { type: D.STRING(64), allowNull: false, unique: true },
      payload: { type: D.JSON, allowNull: false },
      issuedAt: { type: D.DATE, allowNull: false },
    },
    { tableName: 'payroll_events', underscored: true, timestamps: false },
  );
