const multer = require('multer');
const path = require('path');

const MIME_BY_EXTENSION = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.csv': 'text/csv', '.txt': 'text/plain',
};
const MIME_ALIASES = { '.csv': ['application/vnd.ms-excel', 'application/csv'] };

const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const extension = path.extname(file.originalname || '').toLowerCase();
    const expectedMime = MIME_BY_EXTENSION[extension];
    const suppliedMime = String(file.mimetype || '').toLowerCase();
    const aliases = MIME_ALIASES[extension] || [];
    if (expectedMime && (suppliedMime === expectedMime || aliases.includes(suppliedMime) || suppliedMime === 'application/octet-stream')) cb(null, true);
    else cb(new Error('Format file belum didukung. Gunakan gambar, PDF, Office, CSV, atau TXT.'), false);
  },
});

module.exports = { documentUpload, MIME_BY_EXTENSION };
