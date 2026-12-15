const { getStaffReadScope } = require('../../utils/staffReadScope');
const db = require('../../models');
const { uploadToR2 } = require('../../utils/r2Upload');

function scope(req, employeeId) {
  const self = !!req.selfOnly;
  const companyId = req.query.companyId || req.body?.companyId || req.user.companyId;
  return getStaffReadScope(req, companyId, employeeId, self);
}

function duration(start, end) {
  const valid = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  if (!valid(start) || !valid(end) || end < start) {
    throw Object.assign(new Error('Rentang tanggal tidak valid'), { status: 400, code: 'INVALID_DATE' });
  }
  return (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
}

exports.list = async (req, res, next) => {
  try {
    const { companyId, employeeId } = await scope(req, req.query.employeeId);
    const where = {};
    if (companyId) where.companyId = companyId;
    if (employeeId) where.employeeId = employeeId;
    if (req.query.type) where.type = req.query.type;
    if (req.query.status) where.status = req.query.status;
    const leaves = await db.LeaveRecord.findAll({ where, order: [['startDate', 'DESC']] });
    res.json({ ok: true, data: { leaves } });
  } catch (error) { next(error); }
};

exports.create = async (req, res, next) => {
  try {
    const admin = !req.selfOnly;
    const { employeeId, companyId } = await scope(req, req.body.employeeId);
    const { type, startDate, endDate } = req.body;
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
    if (!employeeId || !['CUTI', 'IZIN', 'SAKIT'].includes(type) || (!admin && !reason)) {
      return res.status(400).json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Lengkapi karyawan, jenis dan alasan pengajuan' } });
    }
    const totalDays = duration(startDate, endDate);
    const employee = await db.Employee.findOne({ where: { id: employeeId, companyId } });
    if (!employee) return res.status(403).json({ ok: false, error: { code: 'FORBIDDEN', message: 'Karyawan tidak ditemukan di perusahaan ini' } });
    let attachment = admin ? req.body.attachment : null;
    if (req.file) {
      const key = `leave/${companyId}/${Date.now()}-${req.file.originalname}`;
      attachment = await uploadToR2(req.file.buffer, key, req.file.mimetype);
      if (!attachment) throw new Error('Lampiran gagal diunggah');
    }
    const status = admin ? (req.can('leave','approve') && req.body.status || 'PENDING') : type === 'SAKIT' ? 'APPROVED' : 'PENDING';
    const leave = await db.LeaveRecord.create({
      companyId, employeeId, employeeName: employee.fullName, type, startDate, endDate, totalDays,
      paidType: admin && req.body.paidType === 'UNPAID' ? 'UNPAID' : 'PAID', reason, attachment, status,
    });
    res.status(201).json({ ok: true, data: { leave } });
  } catch (error) { next(error); }
};

exports.update = async (req, res, next) => {
  try {
    const { companyId } = await scope(req);
    const where = { id: req.params.id, companyId };
    const { status } = req.body;
    if (status !== undefined && !req.can('leave','approve')) return res.status(403).json({ok:false,error:{message:'Tidak dapat mengubah status'}});
    if (status && !['PENDING', 'APPROVED', 'REJECTED'].includes(status)) {
      return res.status(400).json({ ok: false, error: { code: 'INVALID_STATUS', message: 'Status tidak valid' } });
    }
    if (Object.keys(req.body).length === 1 && ['APPROVED', 'REJECTED'].includes(status)) {
      const [changed] = await db.LeaveRecord.update({ status }, { where: { ...where, status: 'PENDING' } });
      if (!changed) return res.status(409).json({ ok: false, error: { code: 'CONFLICT', message: 'Pengajuan sudah diproses atau tidak tersedia. Muat ulang daftar.' } });
    } else {
      const record = await db.LeaveRecord.findOne({ where });
      if (!record) return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND' } });
      for (const key of ['employeeId', 'employeeName', 'type', 'startDate', 'endDate', 'paidType', 'reason', 'status']) {
        if (req.body[key] !== undefined) record[key] = req.body[key];
      }
      record.totalDays = duration(record.startDate, record.endDate);
      await record.save();
    }
    const leave = await db.LeaveRecord.findOne({ where });
    res.json({ ok: true, data: { leave } });
  } catch (error) { next(error); }
};

exports.remove = async (req, res, next) => {
  try {
    const { companyId } = await scope(req);
    const removed = await db.LeaveRecord.destroy({ where: { id: req.params.id, companyId } });
    if (!removed) return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND' } });
    res.json({ ok: true, data: { message: 'Deleted' } });
  } catch (error) { next(error); }
};

exports.quota = async(req,res,next)=>{
  try{
    const { employeeId, companyId } = await scope(req, req.params.employeeId);
    const year=parseInt(req.query.year||new Date().getFullYear(),10);
    const leaves=await db.LeaveRecord.findAll({ where:{ companyId, employeeId, type:'CUTI', status:'APPROVED' }});
    const used=leaves.reduce((s,l)=>s+(l.totalDays||0),0);
    const quota=12; // default annual leave
    res.json({ok:true,data:{ quota, used, remaining: Math.max(0, quota-used), year }});
  }catch(e){next(e);}
};

exports.summary = async(req,res,next)=>{
  try{
    const { employeeId, companyId } = await scope(req, req.params.employeeId);
    const where={ companyId, employeeId };
    if(req.query.periodKey){
      // filter by month if needed: check startDate prefix
      const ym=req.query.periodKey; // YYYY-MM
      where.startDate={ [db.Sequelize.Op.like]: `${ym}%` };
    }
    const leaves=await db.LeaveRecord.findAll({where});
    const summary={ total: leaves.length, byType:{ CUTI:0, SAKIT:0, IZIN:0 }, byStatus:{ APPROVED:0, PENDING:0, REJECTED:0 }, totalDays: leaves.reduce((s,l)=>s+(l.totalDays||0),0)};
    for(const l of leaves){ summary.byType[l.type]=(summary.byType[l.type]||0)+1; summary.byStatus[l.status]=(summary.byStatus[l.status]||0)+1; }
    res.json({ok:true,data:{summary, leaves}});
  }catch(e){next(e);}
};
