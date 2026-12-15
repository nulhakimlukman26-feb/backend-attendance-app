const express = require('express');
const ctrl = require('./leave.controller');
const { authenticate, permit } = require('../../middleware/auth');
const upload = require('../../middleware/upload');
const router = express.Router();

router.get('/', authenticate, permit('leave', 'view', 'employeeLeave', 'employeeDashboard'), ctrl.list);
router.post('/', authenticate, permit('leave', 'create', 'employeeLeave'), upload.single('attachment'), ctrl.create);
router.patch('/:id', authenticate, (req,res,next)=>permit('leave',Object.keys(req.body||{}).length===1 && req.body.status ? 'approve':'update')(req,res,next), ctrl.update);
router.delete('/:id', authenticate, permit('leave', 'delete'), ctrl.remove);
router.get('/:employeeId/quota', authenticate, permit('leave', 'view', 'employeeLeave'), ctrl.quota);
router.get('/:employeeId/summary', authenticate, permit('leave', 'view', 'employeeLeave'), ctrl.summary);

module.exports = router;
