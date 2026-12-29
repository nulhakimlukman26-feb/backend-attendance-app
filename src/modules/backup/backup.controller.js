const db = require('../../models');

exports.exportData = async(req,res,next)=>{
  try{
    const companyId=req.user.companyId;
    if (!companyId || (req.query.companyId && req.query.companyId !== companyId)) return res.sendStatus(403);
    const where={}; if(companyId) where.companyId=companyId;
    const [
      companies, employees, appSettings, periods, records, uploadLogs, cards,
      payrollSnapshots, payslipArchives, payrollActions, thrSettings, thrAdjustments, thrPayments, thrAuditLogs,
      kpiMasters, kpiConfigs, kpiScores, disciplines, leaves, pointTxs, evaluations, sops, regulations,
      departments, contractTypes, positionAllowances, payrollComponents, manualOverrides
    ] = await Promise.all([
      companyId ? db.Company.findAll({where:{ id: companyId }}) : db.Company.findAll(),
      db.Employee.findAll({where}),
      db.AppSetting.findAll({where,attributes:{exclude:['smtpPass']}}),
      db.AttendancePeriod.findAll({where}),
      db.AttendanceRecord.findAll({where}),
      db.UploadLog.findAll({where}),
      db.EmployeeCard.findAll({where}),
      req.user.role==='ADMIN' ? db.PayrollSnapshot.findAll({where}) : [],
      req.user.role==='ADMIN' ? db.PayslipArchive.findAll({where}) : [],
      req.user.role==='ADMIN' ? db.PayrollAction.findAll({where}) : [],
      db.ThrSetting.findAll({where}),
      db.ThrAdjustment.findAll({where}),
      db.ThrPayment.findAll({where}),
      db.ThrAuditLog.findAll({where}),
      db.KpiMaster.findAll(),
      db.KpiConfig.findAll({where}),
      db.KpiScore.findAll({where}),
      db.DisciplineRecord.findAll({where}),
      db.LeaveRecord.findAll({where}),
      db.PointTransaction.findAll({where}),
      db.Evaluation.findAll({where}),
      db.Sop.findAll({where: companyId? {companyId}: {}}),
      db.Regulation.findAll({where}),
      db.Department.findAll({where}),
      db.ContractType.findAll({where}),
      db.PositionAllowance.findAll({where}),
      db.PayrollComponent.findAll({where}),
      db.ManualAttendanceOverride.findAll({where}),
    ]);

    const backup = {
      version: 1,
      exportedAt: new Date().toISOString(),
      companyId,
      data: {
        companies, employees, appSettings, periods, records, uploadLogs, cards,
        payrollSnapshots, payslipArchives, payrollActions, thrSettings, thrAdjustments, thrPayments, thrAuditLogs,
        kpiMasters, kpiConfigs, kpiScores, disciplines, leaves, pointTxs, evaluations, sops, regulations,
        departments, contractTypes, positionAllowances, payrollComponents, manualOverrides,
      }
    };
    res.json({ ok:true, data: backup });
  }catch(e){ next(e); }
};

// General restore only fills missing rows. Existing data, global masters,
// transfers, credentials and financial ledgers are never overwritten.
const restorable = {
  employees:'Employee',periods:'AttendancePeriod',records:'AttendanceRecord',
  uploadLogs:'UploadLog',cards:'EmployeeCard',kpiConfigs:'KpiConfig',kpiScores:'KpiScore',
  disciplines:'DisciplineRecord',leaves:'LeaveRecord',pointTxs:'PointTransaction',
  evaluations:'Evaluation',sops:'Sop',regulations:'Regulation',departments:'Department',
  contractTypes:'ContractType',positionAllowances:'PositionAllowance',
  payrollComponents:'PayrollComponent',manualOverrides:'ManualAttendanceOverride',
};
exports.importData = async(req,res,next) => {
  try {
    const {version,confirmed,companyId,data} = req.body;
    const invalid = () => {throw Object.assign(new Error('Cadangan atau konfirmasi tidak valid.'),{status:422});};
    if (version !== 1 || confirmed !== true || companyId !== req.companyId || !Array.isArray(data?.employees)
        || !Object.values(data).every(Array.isArray)) invalid();
    const result = await db.sequelize.transaction(async transaction => {
      const counts = {};
      for (const [key,name] of Object.entries(restorable)) {
        const rows = data[key] || [];
        if (!rows.length) continue;
        const model = db[name];
        if (rows.some(row => !row || typeof row.id !== 'string' || !row.id || row.companyId !== companyId)) invalid();
        const existing = await model.findAll({where:{id:rows.map(row=>row.id)},attributes:['id'],transaction});
        const ids = new Set(existing.map(r=>r.id));
        const missing = rows.filter(row=>!ids.has(row.id));
        if (!missing.length) continue;
        for (const [field,target] of [['employeeId',db.Employee],['periodId',db.AttendancePeriod]]) {
          const refs = [...new Set(missing.map(r=>r[field]).filter(Boolean))];
          if (refs.length && await target.count({where:{id:refs,companyId},transaction}) !== refs.length) invalid();
        }
        await model.bulkCreate(missing,{validate:true,transaction});
        counts[key] = missing.length;
      }
      return counts;
    });
    res.json({ok:true,data:{imported:true,counts:result}});
  } catch(e) { next(e); }
};
