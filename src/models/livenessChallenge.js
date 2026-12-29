'use strict';
module.exports = (sequelize, T) => sequelize.define('LivenessChallenge', {
  id: { type: T.UUID, primaryKey: true },
  enrollmentId: { type: T.UUID, allowNull: true },
  sessionId: { type: T.STRING, allowNull: false },
  companyId: { type: T.STRING, allowNull: false },
  employeeId: { type: T.STRING, allowNull: false },
  type: { type: T.STRING(12), allowNull: false },
  firstTurn: { type: T.STRING(5), allowNull: false },
  expiresAt: { type: T.DATE, allowNull: false },
}, {
  tableName: 'liveness_challenges', timestamps: false, underscored: true,
  indexes: [{ fields: ['company_id', 'expires_at'] }],
});
