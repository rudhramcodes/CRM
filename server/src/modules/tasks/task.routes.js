import { Router } from 'express';
import multer from 'multer';
import ApiError from '../../utils/ApiError.js';
import { verifyToken } from '../../middleware/auth.js';
import { authorize } from '../../middleware/auth.js';
import { attachClientProfile } from '../../middleware/clientPortal.js';
import validate, { validateQuery } from '../../middleware/validate.js';
import { ROLES } from '../../constants/index.js';
import {
  createTaskSchema, updateTaskSchema, tasksQuerySchema,
  addDependencySchema, addTimeEntrySchema, addChecklistSchema,
  updateChecklistSchema, reorderChecklistSchema, reorderTasksSchema,
  bulkUpdateSchema, addCommentSchema, dashboardQuerySchema, reportQuerySchema,
} from './task.validation.js';
import * as ctrl from './task.controller.js';
import { assertVisible } from './task.service.js';

const router = Router();
router.use(verifyToken);
// Every /:id route: a task outside your view (your work, your projects, your team) is "not found".
router.param('id', (req, _res, next, id) => {
  if (!/^[a-f\d]{24}$/i.test(id)) return next();
  assertVisible(id, req.user).then(() => next(), next);
});

const STAFF = [ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD, ROLES.EMPLOYEE];
const taskReadAuth = [authorize(...STAFF, ROLES.CLIENT), attachClientProfile];

// Must be before /:id routes to avoid Express matching as id param
router.get('/watching', ...taskReadAuth, ctrl.getWatchedTasks);
router.get('/workload', authorize(...STAFF), ctrl.workload);
router.get('/dashboard', authorize(...STAFF), validateQuery(dashboardQuerySchema), ctrl.dashboard);
router.get('/report', authorize(...STAFF), validateQuery(reportQuerySchema), ctrl.report);
router.get('/report/:userId([a-fA-F0-9]{24})', authorize(...STAFF), ctrl.scorecard);
router.patch('/reorder', authorize(...STAFF), validate(reorderTasksSchema), ctrl.reorderTasks);
router.patch('/bulk', authorize(...STAFF), validate(bulkUpdateSchema), ctrl.bulkUpdate);

// Core CRUD
router.get('/', ...taskReadAuth, validateQuery(tasksQuerySchema), ctrl.list);
router.get('/:id', ...taskReadAuth, ctrl.getById);
router.post('/', authorize(...STAFF), validate(createTaskSchema), ctrl.create);
router.patch('/:id', authorize(...STAFF), validate(updateTaskSchema), ctrl.update);
router.delete('/:id', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN), ctrl.remove);

// Subtasks
router.get('/:id/subtasks', ...taskReadAuth, ctrl.getSubtasks);

// Dependencies
router.get('/:id/dependencies', ...taskReadAuth, ctrl.getDependencies);
router.post('/:id/dependencies', authorize(...STAFF), validate(addDependencySchema), ctrl.addDependency);
router.delete('/:id/dependencies/:depId', authorize(...STAFF), ctrl.removeDependency);

// Task chat files: up to 5 photos or PDFs, 10 MB each (same limits as project chat).
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
  fileFilter: (_req, f, cb) => cb(null, /^(image\/|application\/pdf$)/.test(f.mimetype)),
});
const chatFiles = (req, res, next) => upload.array('files', 5)(req, res, (err) => next(err && ApiError.badRequest(
  err.code === 'LIMIT_FILE_SIZE' ? 'Each file must be 10 MB or less' : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE' ? 'Up to 5 files per message' : err.message,
)));

// Comments — staff + client (client scoped + own-delete enforced in service)
router.post('/:id/comments', authorize(...STAFF, ROLES.CLIENT), attachClientProfile, chatFiles, validate(addCommentSchema), ctrl.addComment);
router.delete('/:id/comments/:commentId', authorize(...STAFF, ROLES.CLIENT), attachClientProfile, ctrl.removeComment);

// Checklists — staff only
router.post('/:id/checklist', authorize(...STAFF), validate(addChecklistSchema), ctrl.addChecklistItem);
router.patch('/:id/checklist/:itemId', authorize(...STAFF), validate(updateChecklistSchema), ctrl.updateChecklistItem);
router.delete('/:id/checklist/:itemId', authorize(...STAFF), ctrl.removeChecklistItem); // task managers (checked in the service)

// Watchers — staff only (client blocked)
router.post('/:id/watch', authorize(...STAFF), ctrl.watchTask);
router.delete('/:id/watch', authorize(...STAFF), ctrl.unwatchTask);

// Time Tracking — staff only (client blocked)
router.post('/:id/time', authorize(...STAFF), validate(addTimeEntrySchema), ctrl.addTimeEntry);
router.delete('/:id/time/:entryId', authorize(...STAFF), ctrl.removeTimeEntry);

export default router;
