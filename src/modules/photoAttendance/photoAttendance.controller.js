const { attendanceDay } = require('../payroll/attendancePolicy.mjs');
function validatePair(row) {
  if (attendanceDay(row).invalid) throw Object.assign(new Error('Jam pulang harus setelah jam masuk.'),{status:422,code:'INVALID_TIME_ORDER'});
}
const { z } = require('zod');
const { randomUUID } = require('node:crypto');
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
  PROFILE_PHOTO_REQUIRED: 'Foto profil karyawan belum tersedia. Hubungi HR atau admin untuk mengunggah foto profil.',
  INVALID_PROFILE: 'Foto profil tidak dapat digunakan untuk verifikasi wajah. Minta HR atau admin menggantinya dengan foto wajah Anda sendiri yang jelas.',
  INVALID_PHOTO: 'Foto selfie tidak dapat dibaca. Ambil ulang foto Anda.',
  FACE_NOT_FOUND: 'Wajah tidak terdeteksi pada selfie. Ambil ulang foto dengan wajah menghadap kamera dan pencahayaan yang cukup.',
  MULTIPLE_FACES: 'Lebih dari satu wajah terdeteksi. Ambil ulang foto dengan hanya wajah Anda dalam bingkai.',
  FACE_MISMATCH: 'Wajah pada selfie tidak cocok dengan foto profil karyawan. Ambil ulang foto atau hubungi HR jika foto profil perlu diperbarui.',
  FACE_VERIFICATION_UNAVAILABLE: 'Verifikasi wajah sedang tidak tersedia. Coba kirim absensi lagi dalam beberapa saat.',
};

function isCalendarDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function serializeCheckin(record) {
  const checkin = record.toJSON();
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

exports.checkin = async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ ok: false, error: { code: 'PHOTO_REQUIRED', message: 'Foto selfie wajib diunggah (field photo)' } });
    if (!photoMagicOk(req.file.buffer, req.file.mimetype)) {
      return res.status(400).json({ ok: false, error: { code: 'INVALID_PHOTO', message: 'File foto tidak valid/rusak' } });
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

    const companyId = resolveCompanyId(req);
    if (!companyId) return res.status(400).json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'companyId wajib' } });

    const employeeId = await resolveSubmitEmployee(req, res);
    if (!employeeId) return; // response already sent

    const employee = await db.Employee.findByPk(employeeId);
    if (!employee) return res.status(404).json({ ok: false, error: { code: 'EMPLOYEE_NOT_FOUND', message: 'Data employee tidak ditemukan' } });
    if (String(employee.companyId) !== String(companyId)) {
      return res.status(400).json({ ok: false, error: { code: 'COMPANY_MISMATCH', message: 'Employee bukan bagian dari perusahaan ini' } });
    }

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
    const faceResult = await faceVerification.verifyAttendanceFace(employee.photo, req.file.buffer);
    if (faceResult !== 'MATCH') {
      const status = faceResult === 'FACE_VERIFICATION_UNAVAILABLE' ? 503 : 422;
      return res.status(status).json({ ok: false, error: { code: faceResult, message: FACE_ERRORS[faceResult] } });
    }

    const key = `attendance-photos/${companyId}/${date}/${employeeId}-${type}-${randomUUID()}.${photoExt(req.file.mimetype)}`;
    let photoUrl;
    let readyToCommit = false;
    let result;
    try {
      result = await db.sequelize.transaction(async (transaction) => {
        // Serialize submissions for this employee and confirm the profile is still current.
        const current = await db.Employee.findByPk(employeeId, { transaction, lock: transaction.LOCK.UPDATE });
        if (!current || current.photo !== employee.photo || current.companyId !== employee.companyId) return { profileChanged: true };
        const duplicate = await db.PhotoAttendance.findOne({ where, transaction });
        if (duplicate) return { duplicate };

        photoUrl = await uploadToR2(req.file.buffer, key, req.file.mimetype, { privateReference: true });
        if (!photoUrl) warnings.push('R2 belum dikonfigurasi — foto tidak tersimpan permanen');
        const checkin = await db.PhotoAttendance.create({
          companyId,
          employeeId,
          employeeName: current.fullName,
          type,
          date,
          time,
          photoUrl,
          latitude,
          longitude,
          distanceMeters,
          insideGeofence,
          status: pending ? 'PENDING' : 'APPROVED',
          submittedBy: req.user.sub,
          verifiedAt: pending ? null : new Date(),
          verifyNote: pending ? null : 'Wajah cocok dengan foto profil karyawan',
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
    if (result.profileChanged) {
      return res.status(409).json({ ok: false, error: {
        code: 'PROFILE_CHANGED', message: 'Data profil karyawan baru saja berubah. Kirim ulang absensi untuk verifikasi.',
      } });
    }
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
