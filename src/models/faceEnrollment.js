'use strict';
module.exports = (sequelize, T) => sequelize.define('FaceEnrollment', {
  id: { type: T.UUID, primaryKey: true, defaultValue: T.UUIDV4 },
  employeeId: {
    type: T.STRING, allowNull: false, unique: true,
    references: { model: 'employees', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE',
  },
  companyId: { type: T.STRING, allowNull: false },
  enrolledBy: { type: T.STRING, allowNull: false },
  enrolledAt: { type: T.DATE, allowNull: false, defaultValue: T.NOW },
  selfieDigest: { type: T.STRING(64) },
  sfaceTemplate: { type: T.BLOB, allowNull: false },
}, {
  tableName: 'face_enrollments', timestamps: false, underscored: true,
  defaultScope: { attributes: { exclude: ['sfaceTemplate', 'selfieDigest'] } },
});
