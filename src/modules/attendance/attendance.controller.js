const { attendanceDay } = require('../payroll/attendancePolicy.mjs');
const { getStaffReadScope } = require('../../utils/staffReadScope');
const db = require('../../models');
const { parseAttendanceFile } = require('../../utils/attendanceParser');
const { uploadToR2 } = require('../../utils/r2Upload');
const { Op } = require('sequelize');
const {
  resolvePeriodFilter,
  parsePrefixedKey,
  applyDateWhere,
  endOfMonth,
} = require('../../utils/periodFilter');

// Helper: generate summary similar to src/core/summaryGen.js (simplified server truth)
// For now we compute basic aggregates; detailed calc can be expanded later.
function generateServerSummary(period, records, employees, settings, filterMeta) {
  const { calcDay, zeroTotals, addTotals, settingsOrDefaults } = require('../../utils/attendanceCalc');
  const totalRecords = records.length;
  const byStatus = records.reduce((acc,r)=>{ acc[r.status]=(acc[r.status]||0)+1; return acc;},{});
  const employeeById = {};
  for (const e of employees || []) {
    const plain = e && typeof e.toJSON === 'function' ? e.toJSON() : e;
    if (plain && plain.id !== undefined) employeeById[plain.id] = plain;
  }
  const byEmployee = {};
  let totals = zeroTotals();
  for (const r of records) {
    if (!byEmployee[r.employeeId]) byEmployee[r.employeeId] = { employeeId:r.employeeId, hadir:0, tidakHadir:0, tidakLengkap:0, ...zeroTotals() };
    const evaluated = attendanceDay(r, settings || {});
    if (evaluated.value) byEmployee[r.employeeId].hadir += evaluated.value;
    else if (evaluated.review) byEmployee[r.employeeId].tidakLengkap++;
    else byEmployee[r.employeeId].tidakHadir++;
    const day = calcDay(r, settings || {}, employeeById[r.employeeId]);
    byEmployee[r.employeeId] = { ...byEmployee[r.employeeId], ...addTotals(byEmployee[r.employeeId], day) };
    totals = addTotals(totals, day);
  }
  const cfg = settingsOrDefaults(settings);
  return {
    periodKey: period ? period.key : (filterMeta?.key || filterMeta?.periodKey || null),
    label: period ? period.label : (filterMeta?.label || null),
    filter: filterMeta || null,
    totalEmployees: employees.length,
    totalRecords,
    statusBreakdown: byStatus,
    byEmployee: Object.values(byEmployee),
    lateOvertime: totals,
    thresholds: {
      normalStart: cfg.normalStart,
      overtimeStart: cfg.overtimeStart,
      latePenaltyPerMinute: cfg.latePenaltyPerMinute,
      latePenaltyMaxMinutes: cfg.latePenaltyMaxMinutes,
      maxOvertimeMinutes: cfg.maxOvertimeMinutes,
      overtimeDivisor: 173,
    },
    generatedAt: new Date().toISOString(),
  };
}

// XLSX dates are constructed at local midnight and represent calendar days.
function spreadsheetDate(date) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

exports.upload = async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ ok:false, error:{code:'NO_FILE', message:'File .xlsx wajib'}});
    const companyId = req.body.companyId || req.query.companyId || req.user.companyId || req.headers['x-company-id'];
    if (companyId !== req.companyId) return res.sendStatus(403);
    if (!companyId) return res.status(400).json({ ok:false, error:{code:'VALIDATION_ERROR', message:'companyId wajib (header x-company-id atau body companyId)'}});

    const company = await db.Company.findByPk(companyId);
    if (!company) return res.status(404).json({ ok:false, error:{code:'COMPANY_NOT_FOUND'}});

    const parsed = parseAttendanceFile(req.file.buffer, req.file.originalname);
    if (parsed.error && parsed.employees.length===0) {
      await db.UploadLog.create({
        companyId, fileName: req.file.originalname, fileSize: req.file.size,
        periodKey: 'unknown', periodLabel: 'unknown', employeeCount:0, recordCount:0,
        status:'FAILED', note: parsed.warnings.join('; '), uploadedBy: req.user.sub,
      });
      return res.status(400).json({ ok:false, error:{code:'PARSE_ERROR', message: parsed.warnings.join('; ')}});
    }

    const periodStart = parsed.period.start;
    const periodEnd = parsed.period.end;
    const periodStartDate = periodStart ? spreadsheetDate(periodStart) : null;
    const periodEndDate = periodEnd ? spreadsheetDate(periodEnd) : null;
    const periodKey = periodStartDate?.slice(0, 7) || `unknown-${Date.now()}`;
    const label = periodStart ? `${periodStart.toLocaleDateString('id-ID',{month:'long', year:'numeric'})}` : parsed.fileName;

    // Roster validation, replacement rows and the upload log commit together.
    const t = await db.sequelize.transaction();
    try {
      const roster = await db.Employee.findAll({where:{companyId},transaction:t,lock:t.LOCK.UPDATE});
      const reject = message => {throw Object.assign(new Error(message),{status:422,code:'IMPORT_INVALID'});};
      for (const emp of parsed.employees) {
        if (emp.company && ![company.name,company.id].includes(emp.company)) reject('Perusahaan pada file tidak sesuai.');
        const lower = emp.name.trim().toLowerCase();
        const matched = roster.filter(e=>[e.fullName,...(e.attendanceAliases || [])].some(n=>String(n).trim().toLowerCase()===lower));
        const exact = emp.userId && roster.find(e=>e.id===emp.userId);
        if (exact && !matched.includes(exact)) reject('Nama dan ID tidak cocok untuk '+emp.name);
        if (emp.company && emp.userId && !exact) reject('ID karyawan tidak ditemukan pada perusahaan aktif.');
        if (!exact && matched.length !== 1) reject('Periksa ID dan alias di master karyawan untuk '+emp.name);
        emp.employeeId = (exact || matched[0]).id;
        const transfer = await db.EmployeeTransfer.findOne({where:{employeeId:emp.employeeId,toCompanyId:companyId,appliedAt:{[Op.ne]:null}},order:[['effectiveDate','DESC']],transaction:t});
        if (transfer && emp.records.some(r=>(r.checkIn || r.checkOut) && spreadsheetDate(r.date)<transfer.effectiveDate))
          reject('Ada jam absensi sebelum tanggal mutasi untuk '+emp.name);
      }

      let period = await db.AttendancePeriod.findOne({ where:{ companyId, key: periodKey }, transaction:t });
      if (period) {
        period.fileName = req.file.originalname;
        period.periodStart = periodStartDate || period.periodStart;
        period.periodEnd = periodEndDate || period.periodEnd;
        period.label = label;
        await period.save({ transaction:t });
        // Keep the history of employees who have since moved to another company.
        await db.AttendanceRecord.destroy({ where:{ periodId: period.id, employeeId:roster.map(e=>e.id) }, transaction:t });
      } else {
        period = await db.AttendancePeriod.create({
          companyId, key: periodKey, label, fileName: req.file.originalname,
          periodStart: periodStartDate,
          periodEnd: periodEndDate,
          uploadedBy: req.user.sub,
        }, { transaction:t });
      }

      // Build records
      const recordsToCreate=[];
      const recordsByEmployeeDate = new Map();
      for (const emp of parsed.employees) {
        const eid = emp.employeeId;
        if (!eid) continue;
        for (const rec of emp.records) {
          const row = {
            periodId: period.id,
            companyId,
            employeeId: eid,
            date: spreadsheetDate(rec.date),
            checkIn: rec.checkIn,
            checkOut: rec.checkOut,
            rawTimestamps: rec.rawTimestamps,
            status: rec.status,
            dataStatus: rec.dataStatus,
          };
          const key = `${eid}|${row.date}`;
          const existing = recordsByEmployeeDate.get(key);
          if (existing) {
            if (existing.checkIn === row.checkIn && existing.checkOut === row.checkOut &&
                JSON.stringify(existing.rawTimestamps) === JSON.stringify(row.rawTimestamps)) continue;
            throw Object.assign(new Error('Terdapat beberapa baris absensi dengan waktu berbeda untuk karyawan dan tanggal yang sama'), {
              status: 400, code: 'DUPLICATE_ATTENDANCE_DATE',
            });
          }
          recordsToCreate.push(row);
          recordsByEmployeeDate.set(key, row);
        }
      }

      // XLSX uploads replace the monthly attendance rows, so overlay approved
      // photo check-ins before inserting the rebuilt period. This keeps photo
      // times in the same records consumed by Detail and Rekap even when the
      // uploaded spreadsheet contains no photo-derived timestamps.
      if (/^\d{4}-\d{2}$/.test(periodKey) && periodEndDate) {
        const approvedPhotos = await db.PhotoAttendance.findAll({
          where: {
            companyId,
            status: 'APPROVED', employeeId:roster.map(e=>e.id),
            date: { [Op.between]: [periodStartDate, periodEndDate] },
          },
          order: [['createdAt', 'ASC']],
          transaction: t,
        });
        for (const photo of approvedPhotos) {
          const key = `${photo.employeeId}|${photo.date}`;
          let row = recordsByEmployeeDate.get(key);
          if (!row) {
            row = {
              periodId: period.id,
              companyId,
              employeeId: photo.employeeId,
              date: photo.date,
              checkIn: null,
              checkOut: null,
              rawTimestamps: [],
            };
            recordsByEmployeeDate.set(key, row);
            recordsToCreate.push(row);
          }
          if (photo.type === 'CHECK_IN') row.checkIn = photo.time || null;
          else if (photo.type === 'CHECK_OUT') row.checkOut = photo.time || null;
          row.isManualOverride = true;
          row.manualReason = `Foto ${photo.type} tercatat`;
          Object.assign(row, row.checkIn && row.checkOut
            ? { status: 'Hadir', dataStatus: 'Valid' }
            : { status: 'Data Tidak Lengkap', dataStatus: 'Data Tidak Lengkap' });
        }
      }

      if (recordsToCreate.length>0) {
        if (recordsToCreate.some(r => attendanceDay(r).invalid))
          throw Object.assign(new Error('Jam pulang harus setelah jam masuk. Periksa file dan foto.'),{status:422});
        const settings = await db.AppSetting.findOne({where:{companyId},transaction:t});
        for (const row of recordsToCreate) {
          const day = attendanceDay(row,settings || {});
          row.status = day.status;
          row.dataStatus = day.dataStatus;
        }
        await db.AttendanceRecord.bulkCreate(recordsToCreate, { transaction:t });
      }

      // R2 upload (outside but before commit? keep inside for atomic, but R2 is external - do after DB but before commit note)
      let fileUrl = null;
      try {
        const key = `attendance/${companyId}/${periodKey}.xlsx`;
        fileUrl = await uploadToR2(req.file.buffer, key, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        if (fileUrl) { period.fileUrl = fileUrl; await period.save({ transaction:t }); }
      } catch (r2e) {
        console.warn('[r2] upload failed', r2e.message);
      }

      const hasWarnings = parsed.warnings.length>0;
      const status = hasWarnings ? 'WARNING' : 'SUCCESS';
      await db.UploadLog.create({
        companyId, fileName: req.file.originalname, fileSize: req.file.size,
        periodKey, periodLabel: label, employeeCount: parsed.employees.length,
        recordCount: recordsToCreate.length, status, note: parsed.warnings.join('; ')||null,
        uploadedBy: req.user.sub,
      }, { transaction:t });

      await t.commit();

      res.json({
        ok:true,
        data:{
          periodKey, label, employeeCount: parsed.employees.length,
          recordCount: recordsToCreate.length, warnings: parsed.warnings, fileUrl,
          period: { id: period.id, key: period.key, label: period.label, periodStart: period.periodStart, periodEnd: period.periodEnd, fileUrl: period.fileUrl },
        },
      });
    } catch(txErr){
      await t.rollback();
      throw txErr;
    }
  } catch(e){ next(e); }
};

exports.listPeriods = async (req, res, next) => {
  try {
    const companyId = req.query.companyId || req.user.companyId || req.headers['x-company-id'];
    const where={}; if(companyId) where.companyId=companyId;
    const periods = await db.AttendancePeriod.findAll({ where, order:[['period_start','DESC']], include:[{ model: db.AttendanceRecord, attributes:['id'] }] });
    // Map to history list shape — deduped and sorted descending (supports MonthPicker.jsx dedupe fallback)
    const seen = new Set();
    const list = [];
    for (const p of periods) {
      if (seen.has(p.key)) continue;
      seen.add(p.key);
      list.push({ key:p.key, label:p.label, fileName:p.fileName, fileUrl:p.fileUrl, periodStart:p.periodStart, periodEnd:p.periodEnd, recordCount: p.AttendanceRecords?.length||0 });
    }
    res.json({ ok:true, data:{ periods:list }});
  } catch(e){ next(e); }
};

exports.getPeriod = async (req, res, next) => {
  try {
    const companyId = req.query.companyId || req.user.companyId || req.headers['x-company-id'];
    // Support prefixed keys: DAY_2026-07-15 etc should resolve to underlying month period for detail view
    // Apply same resolution as PeriodPicker -> MonthPicker normalisation
    const rawKey = req.params.key;
    const parsedKey = parsePrefixedKey(rawKey);
    let lookupKey = rawKey;
    let filterDate = null;
    if (parsedKey.type === 'DAY') {
      lookupKey = parsedKey.monthKey;
      filterDate = parsedKey.date;
    } else if (parsedKey.type === 'YEAR' || parsedKey.type === 'PRESET' || parsedKey.type === 'WEEK') {
      // For year/preset/week there is no single month period; return aggregated via query filtering instead
      // Fall through to filtered records path below
      lookupKey = null;
    }
    if (lookupKey) {
      const where={ key:lookupKey }; if(companyId) where.companyId=companyId;
      const period = await db.AttendancePeriod.findOne({ where });
      if(!period) return res.status(404).json({ ok:false, error:{code:'PERIOD_NOT_FOUND', message:`Periode ${rawKey} tidak ditemukan`}});
      let recordsWhere = { periodId: period.id };
      if (filterDate) recordsWhere.date = filterDate;
      // Also support additional query filters (startDate/endDate etc) if provided
      const filter = resolvePeriodFilter(req.query, {});
      if (!filter.isEmpty && !filter.isAll && !filter.isInvalid && filter.dateFrom) {
        // If filter has date range overlapping this period, narrow recordsWhere
        if (filter.dateFrom === filter.dateTo) recordsWhere.date = filter.dateFrom;
        else recordsWhere.date = { [Op.gte]: filter.dateFrom, [Op.lte]: filter.dateTo };
      }
      const records = await db.AttendanceRecord.findAll({ where: recordsWhere, include:[{ model: db.Employee, attributes:['id','fullName','department']}], order:[['date','ASC'],['employee_id','ASC']] });
      res.json({ ok:true, data:{ period, records, filter: filterDate ? { type:'DAY', date: filterDate, key: rawKey } : null }});
      return;
    }
    // Non-month keys: filter records directly by date range across all periods
    const filter = resolvePeriodFilter({ periodKey: rawKey, ...req.query }, {});
    if (filter.isInvalid) return res.status(400).json({ ok:false, error:{ code:'VALIDATION_ERROR', message: filter.error.message }});
    const where={ companyId };
    applyDateWhere(where, 'date', filter);
    // Try to include period info if possible: find periods overlapping range
    const records = await db.AttendanceRecord.findAll({ where, include:[{ model: db.Employee, attributes:['id','fullName','department']}], order:[['date','ASC']], limit: Math.min(parseInt(req.query.limit||'200'), 1000) });
    // Find representative period if WEEK/YEAR etc: latest period overlapping
    let period = null;
    if (records.length>0) {
      period = await db.AttendancePeriod.findOne({ where:{ id: records[0].periodId }});
    }
    res.json({ ok:true, data:{ period, records, filter }});
  } catch(e){ next(e); }
};

exports.getSummary = async (req, res, next) => {
  try {
    const companyId = req.query.companyId || req.user.companyId || req.headers['x-company-id'];
    // Unified filter: route :key + query params (type, date, startDate, endDate, year, preset, periodKey etc)
    // Frontend may call GET /attendance/periods/:key/summary?filter=... or via applyPeriodFilter cfg as query
    const filter = resolvePeriodFilter(req.query, req.params);
    if (filter.isInvalid) return res.status(400).json({ ok:false, error:{ code:'VALIDATION_ERROR', message: filter.error.message, details: filter.error.errors }});
    if (filter.isAll) {
      // Unfiltered summary across all periods for company
      const records = await db.AttendanceRecord.findAll({ where:{ companyId }});
      const employees = await db.Employee.findAll({ where:{ companyId }, include:[{model:db.EmployeePayrollComponent,as:'payrollComponents'}] });
      let settings=null; try{ settings = await db.AppSetting.findOne({ where:{ companyId }});}catch{}
      const summary = generateServerSummary({ key:'ALL', label:'Semua Periode' }, records, employees, settings, filter);
      return res.json({ ok:true, data:{ summary, period: null, recordsCount: records.length, filter }});
    }
    // If filter empty and no route key, fallback to activePeriodKey or latest period
    let effectiveFilter = filter;
    if (filter.isEmpty && !req.params.key) {
      // No filter provided — try activePeriodKey
      let setting=null; try{ setting = await db.AppSetting.findOne({ where:{ companyId }});}catch{}
      if (setting?.activePeriodKey) {
        effectiveFilter = resolvePeriodFilter({ periodKey: setting.activePeriodKey }, {});
      }
    }
    // Handle each type
    if (effectiveFilter.isEmpty) {
      // Still empty — fallback to original behaviour: try route key as period lookup
      const where={ key:req.params.key }; if(companyId) where.companyId=companyId;
      const period = await db.AttendancePeriod.findOne({ where });
      if(!period) return res.status(404).json({ ok:false, error:{code:'PERIOD_NOT_FOUND', message:`Periode ${req.params.key} tidak ditemukan`}});
      const records = await db.AttendanceRecord.findAll({ where:{ periodId: period.id }});
      const employees = await db.Employee.findAll({ where:{ companyId: period.companyId }, include:[{model:db.EmployeePayrollComponent,as:'payrollComponents'}] });
      let settings=null; try{ settings = await db.AppSetting.findOne({ where:{ companyId: period.companyId }});}catch{}
      const summary = generateServerSummary(period, records, employees, settings, effectiveFilter);
      return res.json({ ok:true, data:{ summary, period, recordsCount: records.length, filter: effectiveFilter }});
    }

    // Now effectiveFilter has type
    const f = effectiveFilter;
    if (f.type === 'MONTH') {
      const period = await db.AttendancePeriod.findOne({ where:{ companyId, key: f.monthKey }});
      if(!period) return res.status(404).json({ ok:false, error:{code:'PERIOD_NOT_FOUND', message:`Periode ${f.monthKey} tidak ditemukan`}});
      const records = await db.AttendanceRecord.findAll({ where:{ periodId: period.id }});
      const employees = await db.Employee.findAll({ where:{ companyId }, include:[{model:db.EmployeePayrollComponent,as:'payrollComponents'}] });
      let settings=null; try{ settings = await db.AppSetting.findOne({ where:{ companyId }});}catch{}
      const summary = generateServerSummary(period, records, employees, settings, f);
      return res.json({ ok:true, data:{ summary, period, recordsCount: records.length, filter: f }});
    }
    if (f.type === 'DAY') {
      const monthKey = f.monthKey;
      const period = await db.AttendancePeriod.findOne({ where:{ companyId, key: monthKey }});
      if(!period) return res.status(404).json({ ok:false, error:{code:'PERIOD_NOT_FOUND', message:`Periode ${monthKey} tidak ditemukan`}});
      const records = await db.AttendanceRecord.findAll({ where:{ periodId: period.id, date: f.date }});
      const employees = await db.Employee.findAll({ where:{ companyId }, include:[{model:db.EmployeePayrollComponent,as:'payrollComponents'}] });
      let settings=null; try{ settings = await db.AppSetting.findOne({ where:{ companyId }});}catch{}
      const summary = generateServerSummary(period, records, employees, settings, f);
      // Override periodKey/label to reflect day
      summary.periodKey = f.key;
      summary.label = f.label;
      summary.date = f.date;
      return res.json({ ok:true, data:{ summary, period, recordsCount: records.length, filter: f }});
    }
    if (f.type === 'WEEK' || f.type === 'PRESET') {
      // Cross-period range: query records by date range across all company's periods
      const where={ companyId }; applyDateWhere(where, 'date', f);
      const records = await db.AttendanceRecord.findAll({ where, order:[['date','ASC']] });
      const employees = await db.Employee.findAll({ where:{ companyId }, include:[{model:db.EmployeePayrollComponent,as:'payrollComponents'}] });
      let settings=null; try{ settings = await db.AppSetting.findOne({ where:{ companyId }});}catch{}
      // Find representative period if possible (first overlapping)
      let period=null;
      if (records.length>0) period = await db.AttendancePeriod.findOne({ where:{ id: records[0].periodId }});
      // If no records but we still have a date range, still return empty summary (200) but with filter
      const summary = generateServerSummary(period || { key: f.key, label: f.label }, records, employees, settings, f);
      summary.periodKey = f.key;
      summary.label = f.label;
      summary.dateFrom = f.dateFrom;
      summary.dateTo = f.dateTo;
      return res.json({ ok:true, data:{ summary, period, recordsCount: records.length, filter: f }});
    }
    if (f.type === 'YEAR') {
      const where={ companyId }; applyDateWhere(where, 'date', f);
      const records = await db.AttendanceRecord.findAll({ where });
      const employees = await db.Employee.findAll({ where:{ companyId }, include:[{model:db.EmployeePayrollComponent,as:'payrollComponents'}] });
      let settings=null; try{ settings = await db.AppSetting.findOne({ where:{ companyId }});}catch{}
      let period=null; // no single month
      const summary = generateServerSummary({ key: f.key, label: f.label }, records, employees, settings, f);
      summary.periodKey = f.key;
      summary.label = f.label;
      summary.year = f.year;
      return res.json({ ok:true, data:{ summary, period, recordsCount: records.length, filter: f }});
    }
    // Fallback
    return res.status(400).json({ ok:false, error:{code:'VALIDATION_ERROR', message:'Filter tidak didukung'}});
  } catch(e){ next(e); }
};

exports.activatePeriod = async (req, res, next) => {
  try {
    const companyId = req.body.companyId || req.query.companyId || req.user.companyId || req.headers['x-company-id'];
    const rawKey = req.params.key;
    // Validate key length and prefix support (VARCHAR 32)
    if (!rawKey || rawKey.length > 32) return res.status(400).json({ ok:false, error:{code:'VALIDATION_ERROR', message:'Key periode terlalu panjang (max 32)'}});
    // Allow MONTH, DAY_, YEAR_, PRESET_, WEEK_ or unknown- prefix fallback
    const parsed = parsePrefixedKey(rawKey);
    // Still allow unknown fallback keys like unknown-timestamp; just store as-is
    let setting = await db.AppSetting.findOne({ where:{ companyId }});
    if(!setting) setting = await db.AppSetting.create({ companyId, activePeriodKey:rawKey });
    else { setting.activePeriodKey=rawKey; await setting.save(); }
    res.json({ ok:true, data:{ activePeriodKey:rawKey, parsed }});
  } catch(e){ next(e); }
};

exports.deletePeriod = async (req, res, next) => {
  try {
    const companyId = req.query.companyId || req.user.companyId || req.headers['x-company-id'];
    // Support prefixed delete: if DAY_ etc, resolve to month
    const rawKey = req.params.key;
    const parsed = parsePrefixedKey(rawKey);
    let lookupKey = rawKey;
    if (parsed.type === 'DAY') lookupKey = parsed.monthKey;
    else if (parsed.type === 'YEAR' || parsed.type === 'PRESET' || parsed.type === 'WEEK') {
      // For non-month keys, delete all periods overlapping range? Instead treat as no-op for now
      return res.status(400).json({ ok:false, error:{code:'VALIDATION_ERROR', message:'Gunakan key YYYY-MM untuk hapus periode'}});
    }
    const where={ key:lookupKey }; if(companyId) where.companyId=companyId;
    const period = await db.AttendancePeriod.findOne({ where });
    if(!period) return res.status(404).json({ ok:false, error:{code:'NOT_FOUND'}});
    await period.destroy();
    res.json({ ok:true, data:{ message:'Deleted'}});
  } catch(e){ next(e); }
};

exports.listRecords = async (req, res, next) => {
  try {
    const { companyId, employeeId } = await getStaffReadScope(req, req.query.companyId || req.user.companyId || req.headers['x-company-id'], req.query.employeeId);
    // Unified period filter resolution (supports periodKey, type+date, type+startDate/endDate, preset, year, dateFrom/dateTo)
    const filter = resolvePeriodFilter(req.query, {});
    if (filter.isInvalid) return res.status(400).json({ ok:false, error:{ code:'VALIDATION_ERROR', message: filter.error.message }});
    const where={};
    if(companyId) where.companyId=companyId;
    if (filter.isAll) {
      // No date filtering
    } else if (!filter.isEmpty) {
      if (filter.type === 'MONTH') {
        const period = await db.AttendancePeriod.findOne({ where:{ key: filter.monthKey, companyId }});
        if(!period) return res.status(404).json({ ok:false, error:{code:'PERIOD_NOT_FOUND', message:`Periode ${filter.monthKey} tidak ditemukan`}});
        where.periodId = period.id;
      } else if (filter.type === 'DAY') {
        // If legacy ?periodKey=DAY_... plus employeeId etc, try to find period but also filter by date
        const period = await db.AttendancePeriod.findOne({ where:{ key: filter.monthKey, companyId }});
        if(period) where.periodId = period.id;
        else {
          // No period found but we still can filter by date directly
          // Return 404 to match KPI behaviour for consistent UX
          return res.status(404).json({ ok:false, error:{code:'PERIOD_NOT_FOUND', message:`Periode ${filter.monthKey} tidak ditemukan`}});
        }
        where.date = filter.date;
      } else if (filter.type === 'YEAR' || filter.type === 'WEEK' || filter.type === 'PRESET') {
        applyDateWhere(where, 'date', filter);
        // Optionally also constrain by overlapping periods if needed (skip for simplicity)
      }
    } else {
      // Legacy fallback: no unified filter, use old query keys directly
      if(req.query.periodKey){
        // Old behaviour handled above, but if isEmpty we still check legacy periodKey without prefix parsing
        // This path already covered by resolvePeriodFilter, so noop
      }
      if(req.query.dateFrom||req.query.dateTo){
        where.date={};
        if(req.query.dateFrom) where.date[Op.gte]=req.query.dateFrom;
        if(req.query.dateTo) where.date[Op.lte]=req.query.dateTo;
      }
    }
    // Additional legacy fields
    if (employeeId) where.employeeId = employeeId;
    // Support department filter via employee join if needed — for payroll/generic we keep simple
    // Support explicit ?department= filter: filter records by employee department
    if(req.query.department){
      // Find employees in that department
      const emps = await db.Employee.findAll({ where:{ companyId, department: req.query.department }, attributes:['id'] });
      const ids = emps.map(e=>e.id);
      if(ids.length===0) return res.json({ ok:true, data:{ records: [], filter }});
      where.employeeId = where.employeeId ? where.employeeId : { [Op.in]: ids };
      if (where.employeeId && typeof where.employeeId === 'string') {
        // if already set to specific employee + department mismatch, handle intersection
        if(!ids.includes(where.employeeId)) return res.json({ ok:true, data:{ records: [], filter }});
      }
      if (where.employeeId && where.employeeId[Op.in]) {
        // already set
      }
    }
    // Legacy dateFrom/dateTo already handled via applyDateWhere; but ensure direct query overrides
    if (!where.date && (req.query.dateFrom||req.query.dateTo)) {
      where.date={};
      if(req.query.dateFrom) where.date[Op.gte]=req.query.dateFrom;
      if(req.query.dateTo) where.date[Op.lte]=req.query.dateTo;
    }
    const limit = Math.min(parseInt(req.query.limit||'100'),500);
    const offset = parseInt(req.query.offset||'0',10) || 0;
    const { count, rows } = await db.AttendanceRecord.findAndCountAll({ where, order:[['date','ASC'],['id','ASC']], limit, offset });
    res.json({ ok:true, data:{ records: rows, total: count, limit, offset, filter: filter.isEmpty ? null : filter }});
  } catch(e){ next(e); }
};

exports.periodOptions = async (req, res, next) => {
  try {
    const companyId = req.query.companyId || req.user.companyId || req.headers['x-company-id'];
    const where={}; if(companyId) where.companyId=companyId;
    const periods = await db.AttendancePeriod.findAll({ where, order:[['period_start','DESC']], attributes:['key','label','periodStart','periodEnd'] });
    const options = periods.map(p=>({ value:p.key, label:p.label, key:p.key }));
    res.json({ ok:true, data:{ options }});
  } catch(e){ next(e); }
};

exports.createOverride = async (req, res, next) => {
  try {
    const companyId = req.body.companyId || req.user.companyId || req.headers['x-company-id'];
    const { empName, date, checkIn, checkOut, reason, rawIn, rawOut } = req.body;
    if(!empName||!date) return res.status(400).json({ ok:false, error:{code:'VALIDATION_ERROR', message:'empName dan date wajib'}});
    if (attendanceDay({date,checkIn,checkOut}).invalid) return res.status(422).json({ok:false,error:{message:'Jam pulang harus setelah jam masuk.'}});
    // Find employee
    let employeeId=null;
    const matches = await db.Employee.findAll({where:{companyId,fullName:empName}});
    if (matches.length !== 1) return res.status(422).json({ok:false,error:{message:'Nama karyawan tidak unik atau tidak terdaftar.'}});
    const emp = matches[0];
    employeeId = emp.id;
    const placement = await db.EmployeeTransfer.findOne({where:{employeeId,toCompanyId:companyId,appliedAt:{[Op.ne]:null}},order:[['effectiveDate','DESC']]});
    if (placement && date < placement.effectiveDate) return res.status(422).json({ok:false,error:{message:'Tanggal sebelum mutasi.'}});
    const override = await db.sequelize.transaction(async transaction=>{
      const lock = transaction.LOCK.UPDATE;
      const where = {companyId,employeeId,date};
      const rec = await db.AttendanceRecord.findOne({where,transaction,lock});
      if (!rec) throw Object.assign(new Error('Baris absensi tidak ditemukan.'),{status:404});
      const existing = await db.ManualAttendanceOverride.findOne({where,transaction,lock});
      const edit = {checkIn:checkIn || null,checkOut:checkOut || null,reason,createdBy:req.user.sub};
      const saved = existing ? await existing.update(edit,{transaction}) :
        await db.ManualAttendanceOverride.create({...where,...edit,empName,rawIn:rec.checkIn,rawOut:rec.checkOut},{transaction});
      const day = attendanceDay({...edit,date},await db.AppSetting.findOne({where:{companyId},transaction}) || {});
      await rec.update({checkIn:edit.checkIn,checkOut:edit.checkOut,isManualOverride:true,manualReason:reason,
        status:day.status,dataStatus:day.dataStatus},{transaction});
      return saved;
    });
    res.json({ ok:true, data:{ override }});
  } catch(e){ next(e); }
};

exports.deleteOverride = async (req, res, next) => {
  try {
    const companyId = req.query.companyId || req.body.companyId || req.user.companyId || req.headers['x-company-id'];
    const { empName, date } = req.query.empName ? req.query : req.body;
    if(!empName||!date) return res.status(400).json({ ok:false, error:{code:'VALIDATION_ERROR'}});
    await db.sequelize.transaction(async transaction=>{
      const where = {companyId,empName,date};
      const row = await db.ManualAttendanceOverride.findOne({where,transaction});
      if (!row) throw Object.assign(new Error('Koreksi manual tidak ditemukan.'),{status:404});
      const record = await db.AttendanceRecord.findOne({where:{companyId,date,employeeId:row.employeeId},transaction,lock:transaction.LOCK.UPDATE});
      if (!record || record.checkIn !== row.checkIn || record.checkOut !== row.checkOut)
        throw Object.assign(new Error('Sumber absensi berubah. Periksa ulang jam.'),{status:409});
      const clocks = {date,checkIn:row.rawIn,checkOut:row.rawOut};
      const day = attendanceDay(clocks,await db.AppSetting.findOne({where:{companyId},transaction}) || {});
      await record.update({...clocks,status:day.status,dataStatus:day.dataStatus,isManualOverride:false,manualReason:null},{transaction});
      await row.destroy({transaction});
    });
    res.json({ ok:true, data:{ message:'Deleted'}});
  } catch(e){ next(e); }
};

exports.listOverrides = async (req, res, next) => {
  try {
    const companyId = req.query.companyId || req.user.companyId || req.headers['x-company-id'];
    const where={}; if(companyId) where.companyId=companyId;
    const filter = resolvePeriodFilter(req.query, {});
    if (!filter.isEmpty && !filter.isAll && !filter.isInvalid) {
      applyDateWhere(where, 'date', filter);
    }
    const overrides = await db.ManualAttendanceOverride.findAll({ where, order:[['date','DESC']]});
    res.json({ ok:true, data:{ overrides, filter: filter.isEmpty ? null : filter }});
  } catch(e){ next(e); }
};

exports.listUploadLogs = async (req, res, next) => {
  try {
    const companyId = req.query.companyId || req.user.companyId || req.headers['x-company-id'];
    const where={}; if(companyId) where.companyId=companyId;
    const logs = await db.UploadLog.findAll({ where, order:[['created_at','DESC']], limit:100 });
    res.json({ ok:true, data:{ logs }});
  } catch(e){ next(e); }
};

exports.deleteUploadLog = async (req, res, next) => {
  try {
    const log = await db.UploadLog.findByPk(req.params.id);
    if(!log) return res.status(404).json({ ok:false, error:{code:'NOT_FOUND'}});
    await log.destroy();
    res.json({ ok:true, data:{ message:'Deleted'}});
  } catch(e){ next(e); }
};
