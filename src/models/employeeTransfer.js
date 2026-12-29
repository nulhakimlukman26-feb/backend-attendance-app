module.exports = (sequelize, T) =>
  sequelize.define(
    'EmployeeTransfer',
    {
      id: { type: T.STRING, primaryKey: true, defaultValue: T.UUIDV4 },
      employeeId: { type: T.STRING, allowNull: false },
      fromCompanyId: { type: T.STRING, allowNull: false },
      toCompanyId: { type: T.STRING, allowNull: false },
      effectiveDate: { type: T.DATEONLY, allowNull: false },
      appliedAt: T.DATE,
      createdBy: { type: T.STRING, allowNull: false },
    },
    {
      tableName: 'employee_transfers',
      underscored: true,
      indexes: [
        { unique: true, fields: ['employee_id', 'effective_date'] },
        { fields: ['applied_at', 'effective_date'] },
      ],
    },
  );
