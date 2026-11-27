'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    const [companyColumns] = await queryInterface.sequelize.query(
      `SELECT COLUMN_TYPE, CHARACTER_SET_NAME, COLLATION_NAME
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companies' AND COLUMN_NAME = 'id'`
    );
    if (!companyColumns.length) throw new Error('Could not inspect companies.id before creating document archives');
    const companyId = companyColumns[0];
    const stringType = companyId.COLUMN_TYPE.startsWith('char(')
      ? Sequelize.CHAR(Number(companyId.COLUMN_TYPE.match(/\d+/)?.[0] || 36))
      : Sequelize.STRING(Number(companyId.COLUMN_TYPE.match(/\d+/)?.[0] || 36));

    await queryInterface.createTable('document_archives', {
      id: { type: Sequelize.STRING(36), primaryKey: true, allowNull: false },
      company_id: { type: stringType, allowNull: false },
      original_name: { type: Sequelize.STRING(180), allowNull: false },
      title: { type: Sequelize.STRING(180), allowNull: false },
      description: { type: Sequelize.TEXT, allowNull: true },
      category: { type: Sequelize.STRING(80), allowNull: false, defaultValue: 'Umum' },
      mime_type: { type: Sequelize.STRING(120), allowNull: false },
      size: { type: Sequelize.BIGINT, allowNull: false },
      storage_key: { type: Sequelize.STRING(512), allowNull: false, unique: true },
      uploaded_by: { type: Sequelize.STRING(36), allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') },
    }, { charset: companyId.CHARACTER_SET_NAME, collate: companyId.COLLATION_NAME });
    await queryInterface.addIndex('document_archives', ['company_id', 'created_at'], { name: 'document_archives_company_created_idx' });
    await queryInterface.addIndex('document_archives', ['company_id', 'category'], { name: 'document_archives_company_category_idx' });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('document_archives');
  },
};
