'use strict';
module.exports = {
  async up(q, T) {
    if (!(await q.describeTable('photo_attendances')).selfie_digest) {
      await q.addColumn('photo_attendances', 'selfie_digest', { type: T.STRING(64) });
      await q.addIndex('photo_attendances', ['selfie_digest']);
    }
    await q.createTable('liveness_challenges', {
      id: { type: T.UUID, primaryKey: true },
      session_id: { type: T.STRING, allowNull: false },
      company_id: { type: T.STRING, allowNull: false },
      employee_id: { type: T.STRING, allowNull: false },
      type: { type: T.STRING(12), allowNull: false },
      first_turn: { type: T.STRING(5), allowNull: false },
      expires_at: { type: T.DATE, allowNull: false },
    });
    await q.addIndex('liveness_challenges', ['company_id', 'expires_at']);
  },
  async down(q) {
    await q.removeColumn('photo_attendances', 'selfie_digest');
    await q.dropTable('liveness_challenges');
  },
};
