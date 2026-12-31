'use strict';
module.exports = {
  async up(q) {
    await q.dropTable('liveness_challenges');
  },
  async down(q, T) {
    await q.createTable('liveness_challenges', {
      id: { type: T.UUID, primaryKey: true },
      enrollment_id: { type: T.UUID },
      session_id: { type: T.STRING, allowNull: false },
      company_id: { type: T.STRING, allowNull: false },
      employee_id: { type: T.STRING, allowNull: false },
      type: { type: T.STRING(12), allowNull: false },
      first_turn: { type: T.STRING(5), allowNull: false },
      expires_at: { type: T.DATE, allowNull: false },
    });
    await q.addIndex('liveness_challenges', ['company_id', 'expires_at']);
  },
};
