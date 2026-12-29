'use strict';
module.exports = {
  async up(q, T) {
    const [[employeeId]] = await q.sequelize.query(
      "SELECT CHARACTER_SET_NAME, COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'id'",
    );
    await q.createTable('face_enrollments', {
      id: { type: T.UUID, primaryKey: true },
      employee_id: {
        type: T.STRING, allowNull: false, unique: true,
        references: { model: 'employees', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE',
      },
      company_id: { type: T.STRING, allowNull: false },
      enrolled_by: { type: T.STRING, allowNull: false },
      enrolled_at: { type: T.DATE, allowNull: false },
      sface_template: { type: T.BLOB, allowNull: false },
    }, { charset: employeeId.CHARACTER_SET_NAME, collate: employeeId.COLLATION_NAME });
    if (!(await q.describeTable('liveness_challenges')).enrollment_id)
      await q.addColumn('liveness_challenges', 'enrollment_id', { type: T.UUID });
  },
  async down(q) {
    const [[row]] = await q.sequelize.query('SELECT COUNT(*) AS n FROM face_enrollments');
    if (Number(row.n)) throw new Error('Masih ada data wajah absensi terdaftar.');
    await q.removeColumn('liveness_challenges', 'enrollment_id');
    await q.dropTable('face_enrollments');
  },
};
