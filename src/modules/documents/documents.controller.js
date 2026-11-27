const crypto = require('crypto');
const path = require('path');
const { Op } = require('sequelize');
const db = require('../../models');
const { getR2Client } = require('../../config/r2');
const { uploadToR2, getSignedR2Url, deleteFromR2 } = require('../../utils/r2Upload');
const { MIME_BY_EXTENSION } = require('../../middleware/documentUpload');
const { parsePagination, paginationMeta } = require('../../utils/pagination');

function companyFromRequest(req) {
  return req.query.companyId || req.body?.companyId || req.user.companyId || req.headers['x-company-id'];
}

function safeDownloadName(value) {
  return String(value || 'dokumen').replace(/[\\/"\r\n]/g, '_').slice(0, 180);
}

function dispositionFor(name, inline) {
  const safe = safeDownloadName(name);
  const fallback = safe.replace(/[^\x20-\x7E]/g, '_');
  const encoded = encodeURIComponent(safe).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${inline ? 'inline' : 'attachment'}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function serializeDocument(row) {
  const document = row.toJSON();
  delete document.storageKey;
  delete document.uploadedBy;
  return document;
}

exports.list = async (req, res, next) => {
  try {
    const companyId = companyFromRequest(req);
    if (!companyId) return res.status(400).json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Pilih perusahaan terlebih dahulu' } });

    const where = { companyId };
    const category = String(req.query.category || '').trim();
    const query = String(req.query.q || '').trim().slice(0, 120);
    if (category && category !== 'ALL') where.category = category;
    if (query) where[Op.or] = [
      { title: { [Op.like]: `%${query}%` } },
      { originalName: { [Op.like]: `%${query}%` } },
      { description: { [Op.like]: `%${query}%` } },
    ];

    const { page, limit, offset } = parsePagination(req.query);
    const { count, rows } = await db.DocumentArchive.findAndCountAll({
      where,
      order: [['created_at', 'DESC']],
      limit,
      offset,
    });
    const totalBytes = Number(await db.DocumentArchive.sum('size', { where: { companyId } })) || 0;
    res.json({
      ok: true,
      data: {
        documents: await Promise.all(rows.map(async (row) => {
          const document = serializeDocument(row);
          if (document.mimeType.startsWith('image/')) {
            try {
              document.thumbnailUrl = await getSignedR2Url(row.storageKey, 600, {
                contentType: document.mimeType,
                contentDisposition: dispositionFor(document.originalName, true),
                cacheControl: 'private, no-store',
              });
            } catch (error) {
              document.thumbnailUrl = null;
              console.warn('[documents] thumbnail link unavailable:', error.message);
            }
          }
          return document;
        })),
        storage: { count: await db.DocumentArchive.count({ where: { companyId } }), totalBytes },
      },
      meta: paginationMeta(count, page, limit),
    });
  } catch (e) { next(e); }
};

exports.upload = async (req, res, next) => {
  let storageKey;
  try {
    if (!req.file) return res.status(400).json({ ok: false, error: { code: 'NO_FILE', message: 'Pilih dokumen atau gambar untuk diunggah' } });
    const companyId = companyFromRequest(req);
    if (!companyId) return res.status(400).json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Pilih perusahaan terlebih dahulu' } });
    if (!getR2Client() || !process.env.R2_BUCKET) {
      return res.status(503).json({ ok: false, error: { code: 'STORAGE_NOT_CONFIGURED', message: 'Penyimpanan dokumen belum dikonfigurasi' } });
    }

    const extension = path.extname(req.file.originalname || '').toLowerCase();
    const mimeType = req.file.mimetype === 'application/octet-stream' ? MIME_BY_EXTENSION[extension] : req.file.mimetype;
    const id = crypto.randomUUID();
    const safeCompanyId = String(companyId).replace(/[^a-zA-Z0-9_-]/g, '_');
    storageKey = `documents/${safeCompanyId}/${id}${extension}`;
    const stored = await uploadToR2(req.file.buffer, storageKey, mimeType);
    if (!stored) return res.status(503).json({ ok: false, error: { code: 'STORAGE_NOT_CONFIGURED', message: 'Penyimpanan dokumen belum dikonfigurasi' } });

    const originalName = safeDownloadName(req.file.originalname);
    const category = String(req.body.category || 'Umum').trim().slice(0, 80) || 'Umum';
    const title = String(req.body.title || path.basename(originalName, extension)).trim().slice(0, 180) || originalName;
    const description = String(req.body.description || '').trim().slice(0, 2000) || null;
    const document = await db.DocumentArchive.create({
      id, companyId, originalName, title, description, category,
      mimeType, size: req.file.size, storageKey, uploadedBy: req.user.sub,
    });
    res.status(201).json({ ok: true, data: { document: serializeDocument(document) } });
  } catch (e) {
    if (storageKey) {
      try { await deleteFromR2(storageKey); } catch (cleanupError) { console.warn('[documents] orphan cleanup failed:', cleanupError.message); }
    }
    next(e);
  }
};

exports.fileUrl = async (req, res, next) => {
  try {
    const companyId = companyFromRequest(req);
    if (!companyId) return res.status(400).json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Pilih perusahaan terlebih dahulu' } });
    const document = await db.DocumentArchive.findOne({ where: { id: req.params.id, companyId } });
    if (!document) return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'Dokumen tidak ditemukan' } });
    const inline = String(req.query.inline || '') === 'true' && (document.mimeType.startsWith('image/') || document.mimeType === 'application/pdf');
    const url = await getSignedR2Url(document.storageKey, 600, {
      contentType: document.mimeType,
      contentDisposition: dispositionFor(document.originalName, inline),
      cacheControl: 'private, no-store',
    });
    if (!url) return res.status(503).json({ ok: false, error: { code: 'STORAGE_NOT_CONFIGURED', message: 'Penyimpanan dokumen belum dikonfigurasi' } });
    res.json({ ok: true, data: { url, expiresIn: 600 } });
  } catch (e) { next(e); }
};

exports.remove = async (req, res, next) => {
  try {
    const companyId = companyFromRequest(req);
    if (!companyId) return res.status(400).json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Pilih perusahaan terlebih dahulu' } });
    const document = await db.DocumentArchive.findOne({ where: { id: req.params.id, companyId } });
    if (!document) return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'Dokumen tidak ditemukan' } });
    const deleted = await deleteFromR2(document.storageKey);
    if (!deleted) return res.status(503).json({ ok: false, error: { code: 'STORAGE_NOT_CONFIGURED', message: 'Penyimpanan dokumen belum dikonfigurasi' } });
    await document.destroy();
    res.json({ ok: true, data: { message: 'Dokumen berhasil dihapus' } });
  } catch (e) { next(e); }
};
