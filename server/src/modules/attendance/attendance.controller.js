import ApiResponse from '../../utils/ApiResponse.js';
import ApiError from '../../utils/ApiError.js';
import * as attendanceService from './attendance.service.js';

const canViewOthersAttendance = (user) =>
  ['super_admin', 'admin', 'team_lead', 'hr'].includes(user?.role);

const scopedEmployeeId = (req, requestedId) => {
  if (!canViewOthersAttendance(req.user)) return req.user._id;
  return requestedId || req.user._id;
};

const assertOwnLeave = (req, leave) => {
  if (canViewOthersAttendance(req.user)) return;
  const ownerId = leave?.employee?._id || leave?.employee;
  if (String(ownerId) !== String(req.user._id)) {
    throw ApiError.forbidden('You can only view your own leave');
  }
};

// ===================== ATTENDANCE =====================

export const clockIn = async (req, res, next) => {
  try {
    const ip = req.ip || req.connection?.remoteAddress;
    const record = await attendanceService.clockIn(req.user._id, req.body, ip);
    ApiResponse.success(res, 200, { attendance: record }, 'Clocked in successfully');
  } catch (error) {
    next(error);
  }
};

export const clockOut = async (req, res, next) => {
  try {
    const record = await attendanceService.clockOut(req.user._id, req.body.location);
    ApiResponse.success(res, 200, { attendance: record }, 'Clocked out successfully');
  } catch (error) {
    next(error);
  }
};

export const startBreak = async (req, res, next) => {
  try {
    const record = await attendanceService.startBreak(req.user._id);
    ApiResponse.success(res, 200, { attendance: record }, 'Break started');
  } catch (error) {
    next(error);
  }
};

export const endBreak = async (req, res, next) => {
  try {
    const record = await attendanceService.endBreak(req.user._id);
    ApiResponse.success(res, 200, { attendance: record }, 'Break ended');
  } catch (error) {
    next(error);
  }
};

export const getTodayStatus = async (req, res, next) => {
  try {
    const employeeId = scopedEmployeeId(req, req.query.employee);
    const record = await attendanceService.getTodayStatus(employeeId);
    ApiResponse.success(res, 200, { attendance: record });
  } catch (error) {
    next(error);
  }
};

export const getSummary = async (req, res, next) => {
  try {
    const employeeId = scopedEmployeeId(req, req.params.employeeId);
    const { date } = req.query;
    const summary = await attendanceService.getAttendanceSummary(employeeId, date);
    ApiResponse.success(res, 200, { summary });
  } catch (error) {
    next(error);
  }
};

export const list = async (req, res, next) => {
  try {
    const query = { ...req.query };
    if (!canViewOthersAttendance(req.user)) {
      query.employee = req.user._id;
    }
    const result = await attendanceService.getAttendanceList(query, {
      page: parseInt(req.query.page) || 1,
      limit: parseInt(req.query.limit) || 10,
      sort: req.query.sort,
    });
    ApiResponse.paginated(res, result.records, result.pagination);
  } catch (error) {
    next(error);
  }
};

export const listRegularizationRequests = async (req, res, next) => {
  try {
    const requests = await attendanceService.getRegularizationRequests(req.query.status || 'pending');
    ApiResponse.success(res, 200, { requests });
  } catch (error) {
    next(error);
  }
};

export const calendar = async (req, res, next) => {
  try {
    const employeeId = scopedEmployeeId(req, req.params.employeeId);
    const year = parseInt(req.query.year) || new Date().getFullYear();
    const month = parseInt(req.query.month) || new Date().getMonth() + 1;
    const records = await attendanceService.getCalendarData(employeeId, year, month);
    ApiResponse.success(res, 200, { records });
  } catch (error) {
    next(error);
  }
};

export const stats = async (req, res, next) => {
  try {
    const employeeId = scopedEmployeeId(req, req.query.employee);
    const { dateFrom, dateTo } = req.query;
    const result = await attendanceService.getStats(employeeId, dateFrom, dateTo);
    ApiResponse.success(res, 200, result);
  } catch (error) {
    next(error);
  }
};

export const getDailyOverviewStats = async (req, res, next) => {
  try {
    const result = await attendanceService.getDailyOverviewStats(req.query.date);
    ApiResponse.success(res, 200, result);
  } catch (error) {
    next(error);
  }
};

export const manualOverride = async (req, res, next) => {
  try {
    const record = await attendanceService.manualOverride(req.params.id, req.body, req.user._id);
    ApiResponse.success(res, 200, { attendance: record }, 'Attendance updated');
  } catch (error) {
    next(error);
  }
};

// ===================== MANUAL ENTRY =====================

export const manualEntry = async (req, res, next) => {
  try {
    const record = await attendanceService.manualEntry(req.body, req.user._id);
    ApiResponse.created(res, { attendance: record }, 'Manual entry created');
  } catch (error) {
    next(error);
  }
};

// ===================== REGULARIZATION =====================

export const requestRegularization = async (req, res, next) => {
  try {
    const record = await attendanceService.requestRegularization(req.user._id, req.body);
    ApiResponse.success(res, 200, { attendance: record }, 'Regularization requested');
  } catch (error) {
    next(error);
  }
};

export const approveRegularization = async (req, res, next) => {
  try {
    const { action, comment } = req.body;
    const record = await attendanceService.approveRegularization(
      req.params.id,
      action,
      req.user._id,
      comment
    );
    ApiResponse.success(res, 200, { attendance: record }, `Regularization ${action}`);
  } catch (error) {
    next(error);
  }
};

// ===================== SHIFT =====================

export const createShift = async (req, res, next) => {
  try {
    const shift = await attendanceService.createShift(req.body, req.user._id);
    ApiResponse.created(res, { shift }, 'Shift created successfully');
  } catch (error) {
    next(error);
  }
};

export const listShifts = async (req, res, next) => {
  try {
    const result = await attendanceService.getShifts({ page: req.query.page, limit: req.query.limit });
    ApiResponse.paginated(res, result.records, result.pagination);
  } catch (error) {
    next(error);
  }
};

export const updateShift = async (req, res, next) => {
  try {
    const shift = await attendanceService.updateShift(req.params.id, req.body);
    ApiResponse.success(res, 200, { shift }, 'Shift updated');
  } catch (error) {
    next(error);
  }
};

export const deleteShift = async (req, res, next) => {
  try {
    await attendanceService.deleteShift(req.params.id);
    ApiResponse.success(res, 200, null, 'Shift deleted');
  } catch (error) {
    next(error);
  }
};

// ===================== LEAVE =====================

export const applyLeave = async (req, res, next) => {
  try {
    const leave = await attendanceService.applyLeave(req.user._id, req.body);
    ApiResponse.created(res, { leave }, 'Leave applied successfully');
  } catch (error) {
    next(error);
  }
};

export const listLeaves = async (req, res, next) => {
  try {
    const result = await attendanceService.getLeaves(
      req.query,
      {
        page: parseInt(req.query.page) || 1,
        limit: parseInt(req.query.limit) || 10,
      },
      req.user
    );
    ApiResponse.paginated(res, result.leaves, {
      ...result.pagination,
      pendingCount: result.pendingCount ?? 0,
    });
  } catch (error) {
    next(error);
  }
};

export const getLeaveById = async (req, res, next) => {
  try {
    const leave = await attendanceService.getLeaveById(req.params.id);
    assertOwnLeave(req, leave);
    ApiResponse.success(res, 200, { leave });
  } catch (error) {
    next(error);
  }
};

export const approveLeave = async (req, res, next) => {
  try {
    const leave = await attendanceService.approveLeave(req.params.id, req.user, req.body.comment);
    ApiResponse.success(res, 200, { leave }, 'Leave approved');
  } catch (error) {
    next(error);
  }
};

export const rejectLeave = async (req, res, next) => {
  try {
    const leave = await attendanceService.rejectLeave(req.params.id, req.user, req.body.comment);
    ApiResponse.success(res, 200, { leave }, 'Leave rejected');
  } catch (error) {
    next(error);
  }
};

export const cancelLeave = async (req, res, next) => {
  try {
    const leave = await attendanceService.cancelLeave(req.params.id, req.user);
    ApiResponse.success(res, 200, { leave }, 'Leave cancelled');
  } catch (error) {
    next(error);
  }
};

export const getLeaveBalance = async (req, res, next) => {
  try {
    const employeeId = scopedEmployeeId(req, req.params.employeeId);
    const balance = await attendanceService.getLeaveBalance(employeeId);
    ApiResponse.success(res, 200, { balance });
  } catch (error) {
    next(error);
  }
};

// ===================== HOLIDAY =====================

export const createHoliday = async (req, res, next) => {
  try {
    const holiday = await attendanceService.createHoliday(req.body, req.user._id);
    ApiResponse.created(res, { holiday }, 'Holiday created');
  } catch (error) {
    next(error);
  }
};

export const listHolidays = async (req, res, next) => {
  try {
    const result = await attendanceService.getHolidays(req.query.year, { page: req.query.page, limit: req.query.limit });
    ApiResponse.paginated(res, result.records, result.pagination);
  } catch (error) {
    next(error);
  }
};

export const updateHoliday = async (req, res, next) => {
  try {
    const holiday = await attendanceService.updateHoliday(req.params.id, req.body);
    ApiResponse.success(res, 200, { holiday }, 'Holiday updated');
  } catch (error) {
    next(error);
  }
};

export const deleteHoliday = async (req, res, next) => {
  try {
    await attendanceService.deleteHoliday(req.params.id);
    ApiResponse.success(res, 200, null, 'Holiday deleted');
  } catch (error) {
    next(error);
  }
};

// ===================== REPORTS =====================

export const dailyReport = async (req, res, next) => {
  try {
    const result = await attendanceService.getDailyReport(req.query.date, { page: req.query.page, limit: req.query.limit });
    ApiResponse.paginated(res, result.records, result.pagination);
  } catch (error) {
    next(error);
  }
};

export const weeklyReport = async (req, res, next) => {
  try {
    const result = await attendanceService.getWeeklyReport(req.query.startDate, { page: req.query.page, limit: req.query.limit });
    ApiResponse.paginated(res, result.records, result.pagination);
  } catch (error) {
    next(error);
  }
};

export const monthlyReport = async (req, res, next) => {
  try {
    const year = parseInt(req.query.year) || new Date().getFullYear();
    const month = parseInt(req.query.month) || new Date().getMonth() + 1;
    const result = await attendanceService.getMonthlyReport(year, month, { page: req.query.page, limit: req.query.limit });
    ApiResponse.paginated(res, result.records, result.pagination);
  } catch (error) {
    next(error);
  }
};

export const bulkImport = async (req, res, next) => {
  try {
    // JSON rows: [{ employee, date, clockIn, clockOut, status }]
    if (!Array.isArray(req.body.records) || !req.body.records.length) throw ApiError.badRequest('Send records: a list of rows to import');
    const result = await attendanceService.bulkImport(req.body.records || [], req.user._id);
    ApiResponse.success(res, 200, result, `Import complete: ${result.imported} imported, ${result.skipped} skipped`);
  } catch (error) {
    next(error);
  }
};
