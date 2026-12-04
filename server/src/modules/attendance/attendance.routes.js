import { Router } from 'express';
import { verifyToken, authorize } from '../../middleware/auth.js';
import validate, { validateQuery } from '../../middleware/validate.js';
import * as attendanceController from './attendance.controller.js';
import {
  clockInSchema,
  clockOutSchema,
  attendanceQuerySchema,
  attendanceUpdateSchema,
  regularizeSchema,
  regularizeActionSchema,
  manualEntrySchema,
  createShiftSchema,
  updateShiftSchema,
  createLeaveSchema,
  leaveQuerySchema,
  leaveActionSchema,
  createHolidaySchema,
  updateHolidaySchema,
  paginationQuerySchema,
  holidayQuerySchema,
  reportQuerySchema,
} from './attendance.validation.js';

const router = Router();

router.use(verifyToken);

// --- Attendance ---

router.post(
  '/clock-in',
  authorize('super_admin', 'admin', 'team_lead', 'employee'),
  validate(clockInSchema),
  attendanceController.clockIn
);

router.post(
  '/clock-out',
  authorize('super_admin', 'admin', 'team_lead', 'employee'),
  validate(clockOutSchema),
  attendanceController.clockOut
);

router.post(
  '/break/start',
  authorize('super_admin', 'admin', 'team_lead', 'employee'),
  attendanceController.startBreak
);

router.post(
  '/break/end',
  authorize('super_admin', 'admin', 'team_lead', 'employee'),
  attendanceController.endBreak
);

router.get(
  '/today',
  authorize('super_admin', 'admin', 'team_lead', 'employee'),
  attendanceController.getTodayStatus
);

router.get(
  '/summary/:employeeId?',
  authorize('super_admin', 'admin', 'team_lead', 'employee'),
  attendanceController.getSummary
);

router.get(
  '/',
  authorize('super_admin', 'admin', 'team_lead', 'employee'),
  validateQuery(attendanceQuerySchema),
  attendanceController.list
);

router.get(
  '/calendar/:employeeId',
  authorize('super_admin', 'admin', 'team_lead', 'employee'),
  attendanceController.calendar
);

router.get(
  '/stats',
  authorize('super_admin', 'admin', 'team_lead', 'employee'),
  attendanceController.stats
);

router.get(
  '/overview-stats',
  authorize('super_admin', 'admin', 'team_lead', 'employee'),
  attendanceController.getDailyOverviewStats
);

router.patch(
  '/:id',
  authorize('super_admin', 'admin'),
  validate(attendanceUpdateSchema),
  attendanceController.manualOverride
);

// --- Manual Entry ---

router.post(
  '/manual',
  authorize('super_admin', 'admin'),
  validate(manualEntrySchema),
  attendanceController.manualEntry
);

// --- Regularization ---

router.get(
  '/regularization/requests',
  authorize('super_admin', 'admin', 'team_lead', 'hr'),
  attendanceController.listRegularizationRequests
);

router.post(
  '/regularize',
  authorize('super_admin', 'admin', 'team_lead', 'employee'),
  validate(regularizeSchema),
  attendanceController.requestRegularization
);

router.patch(
  '/:id/regularize',
  authorize('super_admin', 'admin', 'team_lead', 'hr'),
  validate(regularizeActionSchema),
  attendanceController.approveRegularization
);

// --- Reports ---

router.get(
  '/report/daily',
  authorize('super_admin', 'admin', 'team_lead', 'hr'),
  validateQuery(reportQuerySchema),
  attendanceController.dailyReport
);

router.get(
  '/report/weekly',
  authorize('super_admin', 'admin', 'team_lead', 'hr'),
  validateQuery(reportQuerySchema),
  attendanceController.weeklyReport
);

router.get(
  '/report/monthly',
  authorize('super_admin', 'admin', 'team_lead', 'hr'),
  validateQuery(reportQuerySchema),
  attendanceController.monthlyReport
);

router.post(
  '/import',
  authorize('super_admin', 'admin'),
  attendanceController.bulkImport
);

// --- Shifts ---

router.get(
  '/shifts',
  authorize('super_admin', 'admin', 'team_lead', 'employee'),
  validateQuery(paginationQuerySchema),
  attendanceController.listShifts
);

router.post(
  '/shifts',
  authorize('super_admin', 'admin'),
  validate(createShiftSchema),
  attendanceController.createShift
);

router.patch(
  '/shifts/:id',
  authorize('super_admin', 'admin'),
  validate(updateShiftSchema),
  attendanceController.updateShift
);

router.delete(
  '/shifts/:id',
  authorize('super_admin', 'admin'),
  attendanceController.deleteShift
);

// --- Leaves ---

router.get(
  '/leaves',
  authorize('super_admin', 'admin', 'team_lead', 'employee'),
  validateQuery(leaveQuerySchema),
  attendanceController.listLeaves
);

router.post(
  '/leaves',
  authorize('super_admin', 'admin', 'team_lead', 'employee'),
  validate(createLeaveSchema),
  attendanceController.applyLeave
);

router.get(
  '/leaves/balance/:employeeId',
  authorize('super_admin', 'admin', 'team_lead', 'employee'),
  attendanceController.getLeaveBalance
);

router.get(
  '/leaves/:id',
  authorize('super_admin', 'admin', 'team_lead', 'employee'),
  attendanceController.getLeaveById
);

router.patch(
  '/leaves/:id/approve',
  authorize('super_admin', 'admin', 'team_lead', 'hr'),
  validate(leaveActionSchema),
  attendanceController.approveLeave
);

router.patch(
  '/leaves/:id/reject',
  authorize('super_admin', 'admin', 'team_lead', 'hr'),
  validate(leaveActionSchema),
  attendanceController.rejectLeave
);

// Owners cancel their own; reviewers can cancel anyone's (rules in cancelLeave)
router.patch(
  '/leaves/:id/cancel',
  authorize('super_admin', 'admin', 'team_lead', 'employee'),
  attendanceController.cancelLeave
);

// --- Holidays ---

router.get(
  '/holidays',
  authorize('super_admin', 'admin', 'team_lead', 'employee'),
  validateQuery(holidayQuerySchema),
  attendanceController.listHolidays
);

router.post(
  '/holidays',
  authorize('super_admin', 'admin'),
  validate(createHolidaySchema),
  attendanceController.createHoliday
);

router.patch(
  '/holidays/:id',
  authorize('super_admin', 'admin'),
  validate(updateHolidaySchema),
  attendanceController.updateHoliday
);

router.delete(
  '/holidays/:id',
  authorize('super_admin', 'admin'),
  attendanceController.deleteHoliday
);

export default router;
