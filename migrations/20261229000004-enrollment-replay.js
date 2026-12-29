'use strict';
module.exports = {
  async up(q, T) {
    if (!(await q.describeTable('face_enrollments')).selfie_digest)
      await q.addColumn('face_enrollments', 'selfie_digest', { type: T.STRING(64) });
  },
  async down(q) {
    await q.removeColumn('face_enrollments', 'selfie_digest');
  },
};
