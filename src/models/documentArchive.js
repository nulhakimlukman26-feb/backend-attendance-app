'use strict';
module.exports = (sequelize, DataTypes) => {
  const DocumentArchive = sequelize.define('DocumentArchive', {
    id: { type: DataTypes.STRING, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    companyId: { type: DataTypes.STRING, allowNull: false, field: 'company_id' },
    originalName: { type: DataTypes.STRING, allowNull: false, field: 'original_name' },
    title: { type: DataTypes.STRING, allowNull: false },
    description: DataTypes.TEXT,
    category: { type: DataTypes.STRING(80), allowNull: false, defaultValue: 'Umum' },
    mimeType: { type: DataTypes.STRING(120), allowNull: false, field: 'mime_type' },
    size: { type: DataTypes.BIGINT, allowNull: false },
    storageKey: { type: DataTypes.STRING(512), allowNull: false, field: 'storage_key', unique: true },
    uploadedBy: { type: DataTypes.STRING, allowNull: true, field: 'uploaded_by' },
  }, {
    tableName: 'document_archives',
    underscored: true,
    timestamps: true,
    indexes: [
      { fields: ['company_id', 'created_at'] },
      { fields: ['company_id', 'category'] },
    ],
  });
  return DocumentArchive;
};
