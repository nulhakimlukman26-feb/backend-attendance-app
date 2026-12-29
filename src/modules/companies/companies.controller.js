const db = require('../../models');
const { uploadToR2 } = require('../../utils/r2Upload');

exports.list = async (req, res, next) => {
  try {
    const companies = await db.Company.findAll({ where: req.user.restricted ? {id:req.user.companyId} : {}, order: [['created_at','ASC']] });
    res.json({ ok:true, data:{ companies }});
  } catch(e){ next(e); }
};

exports.create = async (req, res, next) => {
  try {
    const { name, phone, address, email, logo, isDefault } = req.body;
    if (!name) return res.status(400).json({ ok:false, error:{code:'VALIDATION_ERROR', message:'Nama perusahaan wajib diisi'}});
    const existing = await db.Company.findOne({ where:{ name }});
    if (existing) return res.status(409).json({ ok:false, error:{code:'DUPLICATE', message:'Perusahaan dengan nama tersebut sudah ada'}});
    const company = await db.Company.create({ name, phone, address, email, logo, isDefault: !!isDefault });
    if (company.isDefault) {
      await db.Company.update({ isDefault: false }, { where:{ id: { [db.Sequelize.Op.ne]: company.id } } });
    }
    res.status(201).json({ ok:true, data:{ company }});
  } catch(e){ next(e); }
};

exports.getOne = async (req, res, next) => {
  try {
    const company = await db.Company.findByPk(req.params.id);
    if (!company) return res.status(404).json({ ok:false, error:{code:'NOT_FOUND'}});
    res.json({ ok:true, data:{ company }});
  } catch(e){ next(e); }
};

exports.update = async (req, res, next) => {
  try {
    const company = await db.Company.findByPk(req.params.id);
    if (!company) return res.status(404).json({ ok:false, error:{code:'NOT_FOUND'}});
    const fields = ['name','phone','address','email','logo','isDefault'];
    for (const f of fields) if (req.body[f] !== undefined) company[f] = req.body[f];
    await company.save();
    if (company.isDefault) {
      await db.Company.update({ isDefault: false }, { where:{ id: { [db.Sequelize.Op.ne]: company.id } } });
    }
    res.json({ ok:true, data:{ company }});
  } catch(e){ next(e); }
};

exports.remove = async (req, res, next) => {
  try {
    const count = await db.Company.count();
    if (count <= 1) return res.status(400).json({ ok:false, error:{code:'LAST_COMPANY', message:'Tidak dapat menghapus perusahaan terakhir'}});
    const company = await db.Company.findByPk(req.params.id);
    if (!company) return res.status(404).json({ ok:false, error:{code:'NOT_FOUND'}});
    await company.destroy();
    res.json({ ok:true, data:{ message:'Deleted' }});
  } catch(e){ next(e); }
};

exports.activate = async (req, res, next) => {
  try {
    const company = await db.Company.findByPk(req.params.id);
    if (!company) return res.status(404).json({ ok:false, error:{code:'NOT_FOUND'}});
    const {tenant} = require('../../middleware/tenant');
    await tenant.run(company.id,()=>db.sequelize.transaction(async transaction=>{
      await db.AppSetting.findOrCreate({where:{companyId:company.id},defaults:{
        ...require('../settings/settings.controller').DEFAULT_SETTINGS,companyId:company.id,companyName:company.name,
        companyAddress:company.address,companyPhone:company.phone,companyEmail:company.email,companyLogo:company.logo,
      },transaction});
      await db.User.update({activeCompanyId:company.id},{where:{id:req.user.sub},transaction});
    }));
    res.json({ ok:true, data:{ activeCompanyId: company.id }});
  } catch(e){ next(e); }
};

exports.uploadLogo = async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ ok:false, error:{code:'NO_FILE', message:'File logo wajib'}});
    const company = await db.Company.findByPk(req.params.id);
    if (!company) return res.status(404).json({ ok:false, error:{code:'NOT_FOUND'}});
    const key = `companies/${company.id}/logo-${Date.now()}-${req.file.originalname}`;
    const url = await uploadToR2(req.file.buffer, key, req.file.mimetype);
    if (url) company.logo = url;
    else {
      const image = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
      if (image.length > 65000) return res.status(422).json({ok:false,error:{message:'Kecilkan logo atau konfigurasi penyimpanan gambar.'}});
      company.logo = image;
    }
    await company.save();
    res.json({ ok:true, data:{ company, fileUrl: url }});
  } catch(e){ next(e); }
};

// Read-only combined recap. Never change the user's active company for a report.
exports.recap = async (req,res,next) => {
  try {
    if (req.user.restricted) return res.sendStatus(403);
    const month = req.query.periodKey;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.sendStatus(400);
    const { tenant } = require('../../middleware/tenant');
    const { attendanceDay } = require('../payroll/attendancePolicy.mjs');
    const companies = await db.Company.findAll({order:[['name','ASC']]});
    const rows = await Promise.all(companies.map(c => tenant.run(c.id, async () => {
      const where = {companyId:c.id};
      const [people, records, settings] = await Promise.all([
        db.Employee.findAll({where,attributes:['id','employeeStatus','employmentStatus']}),
        db.AttendanceRecord.findAll({where:{...where,date:{[db.Sequelize.Op.between]:[month+'-01',new Date(Date.UTC(+month.slice(0,4),+month.slice(-2),0)).toISOString().slice(0,10)]}}}),
        db.AppSetting.findOne({where}),
      ]);
      const active = people.filter(e => !/draft|resign|exit|nonaktif|inactive/i.test(e.employeeStatus+' '+e.employmentStatus));
      const ids = new Set(active.map(e => e.id));
      const covered = new Set();
      let days = 0, reviews = 0;
      for (const r of records) {
        if (!ids.has(r.employeeId) || !(r.checkIn || r.checkOut)) continue;
        covered.add(r.employeeId);
        const day = attendanceDay(r,settings || {});
        days += day.value;
        if (day.review) reviews++;
      }
      return {id:c.id,name:c.name,active:ids.size,covered:covered.size,days:Math.round(days*100)/100,reviews};
    })));
    res.json({ok:true,data:{rows}});
  } catch(e) {next(e);}
};
