const { attendanceDay } = require('../payroll/attendancePolicy.mjs');
function validatePair(row) {
  if (attendanceDay(row).invalid) throw Object.assign(new Error('Jam pulang harus setelah jam masuk.'),{status:422,code:'INVALID_TIME_ORDER'});
}
const { z } = require('zod');
const { randomUUID, randomInt, createHash } = require('node:crypto');
const { Op } = require('sequelize');
const db = require('../../models');
const { uploadToR2, getSignedR2Url, deleteFromR2 } = require('../../utils/r2Upload');
const { parsePagination, paginationMeta } = require('../../utils/pagination');
const { haversineMeters, isValidLatitude, isValidLongitude, parseCoord } = require('../../utils/geo');
const faceVerification = require('../../utils/attendanceFaceVerification');

const TYPES = ['CHECK_IN', 'CHECK_OUT'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const DATE_RANGE_MESSAGE = 'Tanggal mulai harus sama dengan atau sebelum tanggal akhir';
const FACE_ERRORS = {
  LIVENESS_MOTION: 'Gerakan belum sesuai. Hadap lurus, lalu tolehkan wajah sedikit ke tiap sisi mengikuti gerakan wajah contoh. Jaga kamera tetap diam.',
  LIVENESS_FAILED: 'Wajah belum terverifikasi. Gunakan kamera langsung di tempat terang tanpa pantulan, lalu coba lagi.',
  INVALID_ENROLLMENT: 'Data wajah absensi tidak dapat dibaca. Hubungi HR atau admin untuk pendaftaran ulang.',
  INVALID_PHOTO: 'Foto selfie tidak dapat dibaca. Ambil ulang foto Anda.',
  FACE_NOT_FOUND: 'Wajah tidak terdeteksi pada selfie. Ambil ulang foto dengan wajah menghadap kamera dan pencahayaan yang cukup.',
  MULTIPLE_FACES: 'Lebih dari satu wajah terdeteksi. Ambil ulang foto dengan hanya wajah Anda dalam bingkai.',
  FACE_MISMATCH: 'Wajah tidak cocok dengan wajah terdaftar atau berubah saat pengambilan. Coba lagi atau hubungi HR.',
  FACE_VERIFICATION_UNAVAILABLE: 'Verifikasi wajah sedang tidak tersedia. Coba kirim absensi lagi dalam beberapa saat.',
};

function isCalendarDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function serializeCheckin(record) {
  const checkin = record.toJSON();
  delete checkin.selfieDigest;
  const storedUrl = checkin.photoUrl;
  checkin.photoUrl = null;
  if (!storedUrl) return checkin;

  try {
    const url = new URL(storedUrl);
    const key = decodeURIComponent(url.pathname).match(/\/(attendance-photos\/.+)$/)?.[1];
    const isHttp = ['https:', 'http:'].includes(url.protocol);
    if (!key) {
      if (isHttp) checkin.photoUrl = storedUrl;
      return checkin;
    }

    const parts = key.split('/');
    if (parts.length !== 4 || parts[1] !== String(checkin.companyId) ||
        parts[2] !== checkin.date || !parts[3].startsWith(`${checkin.employeeId}-${checkin.type}-`)) {
      return checkin;
    }
    if (url.protocol === 'r2:' && url.hostname !== process.env.R2_BUCKET) return checkin;
    if (url.protocol === 'r2:' || isHttp) {
      checkin.photoUrl = await getSignedR2Url(key, 3600) || (isHttp ? storedUrl : null);
    }
  } catch {
    // An unreadable reference must not remove attendance status and time.
  }
  return checkin;
}

const verifySchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  note: z.string().max(500).optional(),
});
const bulkVerifySchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(500),
  decision: z.enum(['APPROVED', 'REJECTED']),
  note: z.string().max(500).optional(),
});

function jakartaToday() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

function jakartaTime() {
  return new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
}

// Same rule as the xlsx parser (utils/attendanceParser.js):
// both sides present -> Hadir/Valid, single side -> Data Tidak Lengkap.
async function setAttendanceStatus(row,transaction) {
  const settings = await db.AppSetting.findOne({where:{companyId:row.companyId},transaction});
  const day = attendanceDay(row,settings || {});
  row.status = day.status;
  row.dataStatus = day.dataStatus;
}

function monthBounds(periodKey) {
  const [year, month] = periodKey.split('-').map(Number);
  const label = new Date(year, month - 1, 1).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
  const lastDay = new Date(year, month, 0).getDate();
  return {
    label: label.charAt(0).toUpperCase() + label.slice(1),
    periodStart: `${periodKey}-01`,
    periodEnd: `${periodKey}-${String(lastDay).padStart(2, '0')}`,
  };
}

function resolveCompanyId(req) {
  return (req.body && req.body.companyId) || req.query.companyId || req.user.companyId || req.headers['x-company-id'];
}

// Find-or-create the YYYY-MM period + the employee's day row, then set the
// photo's side (CHECK_IN/CHECK_OUT) and recompute status with the same rule as
// the xlsx parser. Used by both auto-approved submits and manual verification.
async function applyPhotoToAttendance(rec, userId, transaction) {
  const periodKey = String(rec.date).slice(0, 7); // YYYY-MM
  const bounds = monthBounds(periodKey);
  const [period, createdPeriod] = await db.AttendancePeriod.findOrCreate({
    where: { companyId: rec.companyId, key: periodKey },
    defaults: {
      companyId: rec.companyId,
      key: periodKey,
      label: bounds.label,
      periodStart: bounds.periodStart,
      periodEnd: bounds.periodEnd,
      uploadedBy: userId,
    },
    transaction,
  });
  let row = await db.AttendanceRecord.findOne({
    where: { periodId: period.id, employeeId: rec.employeeId, date: rec.date },
    transaction,
  });
  let createdRecord = false;
  if (!row) {
    row = db.AttendanceRecord.build({
      periodId: period.id,
      companyId: rec.companyId,
      employeeId: rec.employeeId,
      date: rec.date,
      rawTimestamps: [],
    });
    createdRecord = true;
  }
  const hhmm = rec.time || jakartaTime();
  if (rec.type === 'CHECK_IN') row.checkIn = hhmm;
  else row.checkOut = hhmm;
  row.isManualOverride = true;
  row.manualReason = `Foto ${rec.type} tercatat`;
  validatePair(row);
  await setAttendanceStatus(row,transaction);
  await row.save({ transaction });
  return { createdPeriod, createdRecord };
}

function attendanceFromRawTimestamps(row) {
  const stamps = Array.isArray(row?.rawTimestamps) ? row.rawTimestamps.map(String).filter(Boolean) : [];
  if (stamps.length >= 2) {
    return { checkIn: stamps[0], checkOut: stamps[stamps.length - 1], status: 'Hadir', dataStatus: 'Valid' };
  }
  if (stamps.length === 1) {
    const match = stamps[0].match(/^(\d{1,2}):(\d{2})/);
    const minutes = match ? Number(match[1]) * 60 + Number(match[2]) : 0;
    const isCheckout = minutes >= 14 * 60;
    return {
      checkIn: isCheckout ? null : stamps[0],
      checkOut: isCheckout ? stamps[0] : null,
      status: 'Data Tidak Lengkap',
      dataStatus: 'Data Tidak Lengkap',
    };
  }
  return { checkIn: null, checkOut: null, status: 'Tidak Hadir', dataStatus: 'No Data' };
}

// Rebuild a day from its non-photo source, then overlay the currently approved
// photo submissions. This makes approve/reject reversible without losing the
// XLSX timestamps or a saved manual override.
async function rebuildPhotoAttendanceDay(rec, transaction) {
  const periodKey = String(rec.date).slice(0, 7);
  const period = await db.AttendancePeriod.findOne({
    where: { companyId: rec.companyId, key: periodKey },
    transaction,
  });
  if (!period) return false;

  let row = await db.AttendanceRecord.findOne({
    where: { periodId: period.id, employeeId: rec.employeeId, date: rec.date },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  const manual = await db.ManualAttendanceOverride.findOne({
    where: { companyId: rec.companyId, employeeId: rec.employeeId, date: rec.date },
    transaction,
  });
  const savedManual = manual ? {
    checkIn: manual.checkIn || null,
    checkOut: manual.checkOut || null,
    status: manual.checkIn && manual.checkOut ? 'Hadir' : (manual.checkIn || manual.checkOut ? 'Data Tidak Lengkap' : 'Tidak Hadir'),
    dataStatus: manual.checkIn && manual.checkOut ? 'Valid' : (manual.checkIn || manual.checkOut ? 'Data Tidak Lengkap' : 'No Data'),
  } : null;
  const fallbackManual = !manual && row?.isManualOverride && row.manualReason && !String(row.manualReason).startsWith('Foto ');
  const base = savedManual || (fallbackManual ? {
    checkIn: row.checkIn || null,
    checkOut: row.checkOut || null,
    status: row.status,
    dataStatus: row.dataStatus,
  } : attendanceFromRawTimestamps(row));
  const photos = await db.PhotoAttendance.findAll({
    where: { companyId: rec.companyId, employeeId: rec.employeeId, date: rec.date, status: 'APPROVED' },
    order: [['createdAt', 'ASC']],
    transaction,
  });

  const next = { ...base };
  for (const photo of photos) {
    if (photo.type === 'CHECK_IN') next.checkIn = photo.time || null;
    else if (photo.type === 'CHECK_OUT') next.checkOut = photo.time || null;
  }
  if (photos.length) {
    Object.assign(next, next.checkIn && next.checkOut
      ? { status: 'Hadir', dataStatus: 'Valid' }
      : { status: 'Data Tidak Lengkap', dataStatus: 'Data Tidak Lengkap' });
  }

  if (!row && photos.length === 0) return false;
  if (!row) {
    row = db.AttendanceRecord.build({
      periodId: period.id,
      companyId: rec.companyId,
      employeeId: rec.employeeId,
      date: rec.date,
      rawTimestamps: [],
    });
  }
  validatePair(next);
  row.checkIn = next.checkIn;
  row.checkOut = next.checkOut;
  await setAttendanceStatus(row,transaction);
  row.isManualOverride = photos.length > 0 || !!manual || !!fallbackManual;
  row.manualReason = photos.length
    ? `Foto ${photos[photos.length - 1].type} tercatat`
    : (manual?.reason || (fallbackManual ? row.manualReason : null));
  await row.save({ transaction });
  return photos.length > 0;
}

// Minimal magic-bytes check (multer already filters mime + extension).
function photoMagicOk(buffer, mimetype) {
  if (!buffer || buffer.length < 12) return false;
  if (mimetype === 'image/jpeg') return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mimetype === 'image/png') return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  if (mimetype === 'image/webp') {
    return buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  }
  return false;
}

function photoExt(mimetype) {
  if (mimetype === 'image/png') return 'png';
  if (mimetype === 'image/webp') return 'webp';
  return 'jpg';
}

// ADMIN and HR may select an employee. Other accounts use their linked employee.
async function resolveSubmitEmployee(req, res) {
  if (['ADMIN', 'HR'].includes(req.user.role)) {
    if (req.body.employeeId) return String(req.body.employeeId);
    const me = await db.User.findByPk(req.user.sub, { attributes: ['employeeId'] });
    if (me && me.employeeId) return me.employeeId;
    res.status(400).json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'employeeId wajib diisi' } });
    return null;
  }
  const me = await db.User.findByPk(req.user.sub, { attributes: ['employeeId'] });
  const linked = me && me.employeeId ? String(me.employeeId) : null;
  if (!linked) {
    res.status(403).json({ ok: false, error: { code: 'ACCOUNT_NOT_LINKED', message: 'Akun belum tertaut ke data employee' } });
    return null;
  }
  if (req.body.employeeId && String(req.body.employeeId) !== linked) {
    res.status(403).json({ ok: false, error: { code: 'FORBIDDEN', message: 'Hanya dapat absen untuk diri sendiri' } });
    return null;
  }
  return linked;
}

function duplicateResponse(res, existing, type, date) {
  const pending = existing.status === 'PENDING';
  return res.status(409).json({
    ok: false,
    error: {
      code: pending ? 'DUPLICATE_PENDING' : 'ALREADY_CHECKED_IN',
      message: pending ? `Sudah ada ${type} PENDING pada ${date}` : `Sudah ada ${type} yang tercatat pada ${date}`,
    },
  });
}

function enrollmentChanged(res) {
  return res.status(409).json({ ok: false, error: {
    code: 'ENROLLMENT_CHANGED', message: 'Pendaftaran wajah berubah. Ulangi verifikasi dengan sesi baru.',
  } });
}

function enrollmentRequired(res) {
  return res.status(403).json({ ok: false, error: {
    code: 'ENROLLMENT_REQUIRED', message: 'Selesaikan pendaftaran wajah setelah masuk sebelum melakukan absensi.',
  } });
}

function enrollmentForbidden(res) {
  return res.status(403).json({ ok: false, error: {
    code: 'ENROLLMENT_FORBIDDEN', message: 'Pendaftaran wajah hanya dapat dilakukan melalui akun karyawan yang tertaut.',
  } });
}

exports.enrollmentStatus = async (req, res, next) => {
  try {
    const enrollment = await db.FaceEnrollment.findOne({
      where: { employeeId: req.params.employeeId, companyId: req.user.companyId },
      attributes: ['id', 'enrolledAt'],
    });
    res.json({ ok: true, data: { enrollment } });
  } catch (err) { next(err); }
};

exports.resetEnrollment = async (req, res, next) => {
  try {
    const { employeeId, id } = req.params;
    const companyId = req.user.companyId;
    const removed = await db.sequelize.transaction(async transaction => {
      const employee = await db.Employee.findByPk(employeeId, {
        attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE,
      });
      if (!employee) return false;
      const count = await db.FaceEnrollment.destroy({ where: { id, employeeId, companyId }, transaction });
      if (count) await db.LivenessChallenge.destroy({ where: { employeeId, companyId }, transaction });
      return count === 1;
    });
    if (!removed) return enrollmentChanged(res);
    res.json({ ok: true, data: { enrollment: null } });
  } catch (err) { next(err); }
};

exports.challengeSchema = z.object({
  employeeId: z.string().min(1).max(255).optional(),
  type: z.enum([...TYPES, 'ENROLL']),
});

exports.challenge = async (req, res, next) => {
  try {
    const employeeId = await resolveSubmitEmployee(req, res);
    if (!employeeId) return;
    const companyId = req.user.companyId;
    const employee = await db.Employee.findByPk(employeeId, { attributes: ['companyId'] });
    if (!employee || employee.companyId !== companyId) {
      return res.status(404).json({ ok: false, error: { code: 'EMPLOYEE_NOT_FOUND', message: 'Data karyawan tidak ditemukan.' } });
    }
    const enrollment = await db.FaceEnrollment.findOne({ where: { employeeId, companyId }, attributes: ['id'] });
    if (req.body.type === 'ENROLL') {
      if (req.user.employeeId !== employeeId) return enrollmentForbidden(res);
      if (enrollment) return enrollmentChanged(res);
    } else if (!enrollment) {
      return enrollmentRequired(res);
    }
    await db.LivenessChallenge.destroy({ where: { companyId, expiresAt: { [Op.lte]: new Date() } } });
    const id = randomUUID();
    const firstTurn = randomInt(2) ? 'LEFT' : 'RIGHT';
    const ttlSeconds = 90;
    await db.LivenessChallenge.create({
      id, sessionId: req.sessionId, companyId, employeeId, type: req.body.type,
      enrollmentId: enrollment?.id ?? null, firstTurn, expiresAt: new Date(Date.now() + ttlSeconds * 1000),
    });
    res.json({ ok: true, data: { challengeId: id, firstTurn, ttlSeconds } });
  } catch (err) {
    next(err);
  }
};

// Delete before inference. Only the winning request may use this challenge, even across API replicas.
async function consumeChallenge(req, employeeId, type) {
  const where = {
    id: req.body.challengeId, sessionId: req.sessionId, companyId: req.user.companyId, employeeId, type,
  };
  const challenge = await db.LivenessChallenge.findOne({ where });
  if (!challenge) return null;
  const consumed = await db.LivenessChallenge.destroy({
    where: { ...where, expiresAt: { [Op.gt]: new Date() } },
  });
  return consumed === 1 ? challenge : null;
}

function captureFiles(req) {
  const photo = req.files?.photo?.[0];
  const turns = req.files?.turns;
  const invalid = (code, message) => { throw Object.assign(new Error(message), { status: 400, code }); };
  if (!photo) invalid('PHOTO_REQUIRED', 'Foto selfie wajib diunggah (field photo)');
  if (turns?.length !== 2 || !z.string().uuid().safeParse(req.body.challengeId).success)
    invalid('LIVENESS_REQUIRED', 'Verifikasi gerakan wajah wajib dilakukan. Buka kamera dan coba lagi.');
  if (![photo, ...turns].every(file => photoMagicOk(file.buffer, file.mimetype)))
    invalid('INVALID_PHOTO', 'File foto tidak valid/rusak');
  return { photo, turns: turns.map(file => file.buffer) };
}

function expiredChallenge(res) {
  return res.status(422).json({ ok: false, error: {
    code: 'LIVENESS_EXPIRED', message: 'Sesi verifikasi sudah berakhir atau tidak sesuai. Ulangi dari kamera.',
  } });
}

function faceError(res, result) {
  const code = Object.hasOwn(FACE_ERRORS, result) ? result : 'FACE_VERIFICATION_UNAVAILABLE';
  return res.status(code === 'FACE_VERIFICATION_UNAVAILABLE' ? 503 : 422)
    .json({ ok: false, error: { code, message: FACE_ERRORS[code] } });
}

// Login enrollment never writes an attendance row or sends a capture to object storage.
exports.enroll = async (req, res, next) => {
  try {
    const { employeeId, companyId, sub } = req.user;
    if (!employeeId || (req.body.employeeId != null && req.body.employeeId !== employeeId) ||
        (req.body.companyId != null && req.body.companyId !== companyId)) return enrollmentForbidden(res);
    const { photo, turns } = captureFiles(req);
    const challenge = await consumeChallenge(req, employeeId, 'ENROLL');
    if (!challenge || challenge.enrollmentId) return expiredChallenge(res);
    const face = await faceVerification.verifyAttendanceFace(null, photo.buffer, turns, challenge.firstTurn);
    if (face.code !== 'ENROLL') return faceError(res, face.code);

    const saved = await db.sequelize.transaction(async transaction => {
      const lock = transaction.LOCK.UPDATE;
      const employee = await db.Employee.findByPk(employeeId, { attributes: ['companyId'], transaction, lock });
      if (employee?.companyId !== companyId) return false;
      const account = await db.User.findByPk(sub, { attributes: ['employeeId', 'activeCompanyId'], transaction, lock });
      if (account?.employeeId !== employeeId || account.activeCompanyId !== companyId) return false;
      const active = await db.FaceEnrollment.findOne({ where: { employeeId, companyId }, attributes: ['id'], transaction });
      if (active) return false;
      await db.FaceEnrollment.create({
        employeeId, companyId, enrolledBy: sub, sfaceTemplate: face.template,
        selfieDigest: createHash('sha256').update(photo.buffer).digest('hex'),
      }, { transaction });
      return true;
    });
    if (!saved) return enrollmentChanged(res);
    res.status(201).json({ ok: true, data: { faceEnrollmentRequired: false } });
  } catch (err) { next(err); }
};

exports.checkin = async (req, res, next) => {
  try {
    const { photo, turns } = captureFiles(req);
    if (req.body.enroll != null) {
      return res.status(400).json({ ok: false, error: {
        code: 'VALIDATION_ERROR', message: 'Pendaftaran wajah hanya tersedia setelah masuk.',
      } });
    }

    const latitude = parseCoord(req.body.latitude);
    const longitude = parseCoord(req.body.longitude);
    if (latitude === null || !isValidLatitude(latitude) || longitude === null || !isValidLongitude(longitude)) {
      return res.status(400).json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'latitude (-90..90) dan longitude (-180..180) wajib valid' } });
    }

    const type = String(req.body.type || 'CHECK_IN').toUpperCase();
    if (!TYPES.includes(type)) return res.status(400).json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'type harus CHECK_IN atau CHECK_OUT' } });

    const date = jakartaToday();
    if (req.body.date && req.body.date !== date) return res.status(422).json({ok:false,error:{message:"Tanggal absen harus hari ini (WIB)."}});
    if (!DATE_RE.test(date)) return res.status(400).json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'date harus format YYYY-MM-DD' } });

    if (req.body.companyId != null && req.body.companyId !== req.user.companyId) {
      return res.status(403).json({ ok: false, error: { code: 'FORBIDDEN', message: 'Perusahaan tidak sesuai sesi.' } });
    }
    const companyId = req.user.companyId;
    if (!companyId) return res.status(400).json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'companyId wajib' } });

    const employeeId = await resolveSubmitEmployee(req, res);
    if (!employeeId) return; // response already sent

    const employee = await db.Employee.findByPk(employeeId, { attributes: ['companyId'] });
    if (!employee) return res.status(404).json({ ok: false, error: { code: 'EMPLOYEE_NOT_FOUND', message: 'Data employee tidak ditemukan' } });
    if (String(employee.companyId) !== String(companyId)) {
      return res.status(400).json({ ok: false, error: { code: 'COMPANY_MISMATCH', message: 'Employee bukan bagian dari perusahaan ini' } });
    }

    const enrollmentWhere = { companyId, employeeId };
    const enrollment = await db.FaceEnrollment.findOne({
      where: enrollmentWhere, attributes: ['id', 'sfaceTemplate', 'selfieDigest'],
    });
    if (!enrollment) return enrollmentRequired(res);

    // Duplicate rule: same employee + date + type may only be resubmitted
    // when all previous submissions were REJECTED. PENDING or APPROVED blocks.
    const where = { companyId, employeeId, date, type, status: { [Op.in]: ['PENDING', 'APPROVED'] } };
    const existing = await db.PhotoAttendance.findOne({ where });
    if (existing) return duplicateResponse(res, existing, type, date);

    // Geofence evaluation against company settings (before storing anything).
    const setting = await db.AppSetting.findOne({ where: { companyId } });
    const enabled = setting ? !!setting.attendanceGeofencingEnabled : true;
    const strict = setting ? !!setting.attendanceStrictMode : false;
    const radius = setting && setting.attendanceRadius ? parseInt(setting.attendanceRadius, 10) : 100;
    const officeLat = setting ? parseFloat(setting.officeLatitude) : NaN;
    const officeLng = setting ? parseFloat(setting.officeLongitude) : NaN;
    const officeSet = Number.isFinite(officeLat) && Number.isFinite(officeLng);
    const warnings = [];
    let distanceMeters = null;
    let insideGeofence = null;
    if (enabled && officeSet) {
      distanceMeters = Math.round(haversineMeters(latitude, longitude, officeLat, officeLng));
      insideGeofence = distanceMeters <= radius;
      if (!insideGeofence && strict) {
        return res.status(422).json({
          ok: false,
          error: {
            code: 'OUT_OF_GEOFENCE',
            message: `Di luar radius kantor (${distanceMeters}m > ${radius}m) — mode ketat aktif`,
          },
        });
      }
    } else if (enabled && !officeSet) {
      warnings.push('Lokasi kantor belum dikonfigurasi. Menunggu verifikasi.');
    }

    const pending = enabled && insideGeofence !== true;
    const time = jakartaTime();
    const challenge = await consumeChallenge(req, employeeId, type);
    if (!challenge) return expiredChallenge(res);
    if (enrollment.id !== challenge.enrollmentId) return enrollmentChanged(res);
    const face = await faceVerification.verifyAttendanceFace(
      enrollment.sfaceTemplate, photo.buffer, turns, challenge.firstTurn,
    );
    if (face.code !== 'MATCH') return faceError(res, face.code);

    const selfieDigest = createHash('sha256').update(photo.buffer).digest('hex');
    const key = `attendance-photos/${companyId}/${date}/${employeeId}-${type}-${randomUUID()}.${photoExt(photo.mimetype)}`;
    let photoUrl;
    let readyToCommit = false;
    let result;
    try {
      result = await db.sequelize.transaction(async (transaction) => {
        // Enrollment, reset and attendance must all agree on the same reference.
        const current = await db.Employee.findByPk(employeeId, {
          attributes: ['companyId', 'fullName'], transaction, lock: transaction.LOCK.UPDATE,
        });
        if (!current || current.companyId !== companyId) return { enrollmentChanged: true };
        const active = await db.FaceEnrollment.findOne({ where: enrollmentWhere, attributes: ['id'], transaction });
        if ((active?.id ?? null) !== challenge.enrollmentId) return { enrollmentChanged: true };
        const duplicate = await db.PhotoAttendance.findOne({ where, transaction });
        if (duplicate) return { duplicate };

        const replay = await db.PhotoAttendance.findOne({
          attributes: ['id'], where: { companyId, employeeId, selfieDigest }, transaction,
        });
        if (replay || selfieDigest === enrollment.selfieDigest) return { replay: true };

        photoUrl = await uploadToR2(photo.buffer, key, photo.mimetype, { privateReference: true });
        if (!photoUrl) warnings.push('R2 belum dikonfigurasi — foto tidak tersimpan permanen');
        const checkin = await db.PhotoAttendance.create({
          companyId,
          employeeId,
          employeeName: current.fullName,
          type,
          date,
          time,
          photoUrl,
          selfieDigest,
          latitude,
          longitude,
          distanceMeters,
          insideGeofence,
          status: pending ? 'PENDING' : 'APPROVED',
          submittedBy: req.user.sub,
          verifiedAt: pending ? null : new Date(),
          verifyNote: pending ? null : 'Gerakan terverifikasi dan wajah cocok dengan wajah terdaftar',
          note: req.body.note ? String(req.body.note).slice(0, 255) : null,
        }, { transaction });
        const integration = pending ? {} : await applyPhotoToAttendance(checkin, req.user.sub, transaction);
        readyToCommit = true;
        return { checkin, integration };
      });
    } catch (txErr) {
      if (photoUrl && !readyToCommit) {
        await deleteFromR2(key).catch((error) => console.warn('[r2] Attendance photo cleanup failed', error.name));
      }
      throw txErr;
    }
    if (result.duplicate) return duplicateResponse(res, result.duplicate, type, date);
    if (result.replay) {
      return res.status(422).json({ ok: false, error: {
        code: 'LIVENESS_REPLAY', message: 'Foto ini sudah pernah digunakan. Ambil foto baru dengan kamera.',
      } });
    }
    if (result.enrollmentChanged) return enrollmentChanged(res);
    const { checkin, integration } = result;

    res.status(201).json({
      ok: true,
      data: {
        checkin: await serializeCheckin(checkin),
        integrated: !pending,
        created: { period: !!integration.createdPeriod, record: !!integration.createdRecord },
        geofence: {
          distanceMeters,
          insideGeofence,
          radiusMeters: radius,
          strictMode: strict,
          office: officeSet
            ? { latitude: officeLat, longitude: officeLng, name: setting.officeLocationName || null }
            : null,
        },
        warnings,
      },
    });
  } catch (e) { next(e); }
};

exports.list = async (req, res, next) => {
  try {
    const companyId = req.query.companyId || req.user.companyId || req.headers['x-company-id'];
    const where = {};
    if (companyId) where.companyId = companyId;
    if (req.query.status) where.status = String(req.query.status).toUpperCase();
    if (req.query.type) where.type = String(req.query.type).toUpperCase();
    if (req.query.employeeId) where.employeeId = req.query.employeeId;
    const { dateFrom, dateTo } = req.query;
    if ((dateFrom !== undefined && !isCalendarDate(dateFrom)) ||
        (dateTo !== undefined && !isCalendarDate(dateTo))) {
      return res.status(400).json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Gunakan tanggal yang sah dalam format YYYY-MM-DD' } });
    }
    if (dateFrom && dateTo && dateFrom > dateTo) {
      return res.status(400).json({ ok: false, error: { code: 'VALIDATION_ERROR', message: DATE_RANGE_MESSAGE } });
    }
    if (dateFrom || dateTo) {
      where.date = {};
      if (dateFrom) where.date[Op.gte] = dateFrom;
      if (dateTo) where.date[Op.lte] = dateTo;
    }
    // Only ADMIN and HR can read another employee's submissions.
    if (!['ADMIN', 'HR'].includes(req.user.role)) {
      const me = await db.User.findByPk(req.user.sub, { attributes: ['employeeId'] });
      if (!me?.employeeId || (where.employeeId && String(where.employeeId) !== String(me.employeeId))) {
        const { page, limit } = parsePagination(req.query);
        return res.json({ ok: true, data: { checkins: [] }, meta: paginationMeta(0, page, limit) });
      }
      where.employeeId = me.employeeId;
    }
    const { page, limit, offset } = parsePagination(req.query);
    const { count, rows } = await db.PhotoAttendance.findAndCountAll({
      where,
      include: [{ model: db.Employee, as: 'employee', attributes: ['id', 'fullName', 'department', 'jobTitle'] }],
      order: [['date', 'DESC'], ['created_at', 'DESC'], ['id', 'DESC']],
      limit,
      offset,
    });
    const checkins = await Promise.all(rows.map(serializeCheckin));
    res.json({ ok: true, data: { checkins }, meta: paginationMeta(count, page, limit) });
  } catch (e) { next(e); }
};

exports.getOne = async (req, res, next) => {
  try {
    const companyId = resolveCompanyId(req);
    const rec = await db.PhotoAttendance.findOne({
      where: { id: req.params.id, ...(companyId ? { companyId } : {}) },
      include: [{ model: db.Employee, as: 'employee', attributes: ['id', 'fullName', 'department', 'jobTitle', 'email'] }],
    });
    if (!rec) return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'Data absensi foto tidak ditemukan' } });
    if (!['ADMIN', 'HR'].includes(req.user.role)) {
      const me = await db.User.findByPk(req.user.sub, { attributes: ['employeeId'] });
      if (!me || String(me.employeeId) !== String(rec.employeeId)) {
        return res.status(403).json({ ok: false, error: { code: 'FORBIDDEN', message: 'Akses ditolak' } });
      }
    }
    res.json({ ok: true, data: { checkin: await serializeCheckin(rec) } });
  } catch (e) { next(e); }
};

exports.verify = async (req, res, next) => {
  let transaction;
  try {
    transaction = await db.sequelize.transaction();
    const rec = await db.PhotoAttendance.findByPk(req.params.id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!rec) {
      await transaction.rollback();
      return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'Data absensi foto tidak ditemukan' } });
    }
    if (rec.status === req.body.decision) {
      await transaction.commit();
      return res.json({ ok: true, data: { checkin: rec, integrated: rec.status === 'APPROVED', unchanged: true } });
    }
    const { decision, note } = req.body;
    rec.status = decision;
    rec.verifiedBy = req.user.sub;
    rec.verifiedAt = new Date();
    rec.verifyNote = note || null;
    await rec.save({ transaction });

    let created = { period: false, record: false };
    if (decision === 'APPROVED') {
      created = await applyPhotoToAttendance(rec, req.user.sub, transaction);
    }
    const integrated = await rebuildPhotoAttendanceDay(rec, transaction);
    await transaction.commit();
    res.json({ ok: true, data: { checkin: rec, integrated, created } });
  } catch (e) {
    if (transaction && !transaction.finished) await transaction.rollback();
    next(e);
  }
};

exports.bulkVerify = async (req, res, next) => {
  let transaction;
  try {
    transaction = await db.sequelize.transaction();
    const { ids, decision, note } = req.body;
    const uniqueIds = [...new Set(ids)];
    const records = [];
    const changed = [];
    for (const id of uniqueIds) {
      const rec = await db.PhotoAttendance.findByPk(id, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!rec) {
        await transaction.rollback();
        return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: `Absensi foto ${id} tidak ditemukan` } });
      }
      records.push(rec);
      if (rec.status === decision) continue;
      rec.status = decision;
      rec.verifiedBy = req.user.sub;
      rec.verifiedAt = new Date();
      rec.verifyNote = note || null;
      await rec.save({ transaction });
      changed.push(rec);
      if (decision === 'APPROVED') await applyPhotoToAttendance(rec, req.user.sub, transaction);
    }

    const affectedDays = new Map();
    for (const rec of records) affectedDays.set(`${rec.companyId}|${rec.employeeId}|${rec.date}`, rec);
    let integratedCount = 0;
    for (const rec of affectedDays.values()) {
      if (await rebuildPhotoAttendanceDay(rec, transaction)) integratedCount += 1;
    }
    await transaction.commit();
    res.json({ ok: true, data: { updatedCount: changed.length, integratedDays: integratedCount, checkins: records } });
  } catch (e) {
    if (transaction && !transaction.finished) await transaction.rollback();
    next(e);
  }
};

exports.remove = async (req, res, next) => {
  try {
    const rec = await db.PhotoAttendance.findByPk(req.params.id);
    if (!rec) return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'Data absensi foto tidak ditemukan' } });
    await rec.destroy();
    res.json({ ok: true, data: { message: 'Deleted (file foto di R2 dipertahankan)' } });
  } catch (e) { next(e); }
};

module.exports.verifySchema = verifySchema;
module.exports.bulkVerifySchema = bulkVerifySchema;
