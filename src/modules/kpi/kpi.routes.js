const express = require('express');
const ctrl = require('./kpi.controller');
const { authenticate, permit } = require('../../middleware/auth');
const { validatePeriodQuery } = require('../../middleware/validate');
const router = express.Router();

router.get('/masters', authenticate, permit('kpiMasters', 'view'), ctrl.listMasters);
router.post('/masters', authenticate, permit('kpiMasters', 'create'), ctrl.createMaster);
router.patch('/masters/:id', authenticate, permit('kpiMasters', 'update'), ctrl.updateMaster);
router.delete('/masters/:id', authenticate, permit('kpiMasters', 'delete'), ctrl.deleteMaster);

router.get('/config', authenticate, permit('kpiConfig', 'view'), ctrl.getConfig);
router.put('/config', authenticate, permit('kpiConfig', 'update'), ctrl.upsertConfig);

router.get('/scores', authenticate, permit('kpiEvaluations', 'view', 'employeeDashboard'), validatePeriodQuery, ctrl.listScores);
router.post('/scores', authenticate, permit('kpiEvaluations', 'update'), ctrl.upsertScore);
router.post('/scores/batch', authenticate, permit('kpiEvaluations', 'update'), ctrl.batchUpsert);
router.post('/scores/custom', authenticate, permit('kpiEvaluations', 'create'), ctrl.createCustom);
router.delete('/scores/:employeeId/:periodKey/:kpiId', authenticate, permit('kpiEvaluations', 'delete'), ctrl.deleteScore);

router.post('/evaluate', authenticate, permit('kpiEvaluations', 'view'), ctrl.evaluate);
router.post('/assigned', authenticate, permit('kpiEvaluations', 'update'), ctrl.assignList); // placeholder

module.exports = router;
