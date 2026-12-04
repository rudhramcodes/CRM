import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import * as meetingController from './meeting.controller.js';
import validate, { validateQuery } from '../../middleware/validate.js';
import { verifyToken, authorize } from '../../middleware/auth.js';
import { attachClientProfile } from '../../middleware/clientPortal.js';
import { ROLES } from '../../constants/index.js';
import {
  createMeetingSchema,
  updateMeetingSchema,
  meetingNotesSchema,
  addActionItemSchema,
  updateActionItemSchema,
  convertActionItemSchema,
  generateLinkSchema,
  meetingsQuerySchema,
  requestMeetingSchema,
} from './meeting.validation.js';

const router = Router();

const STAFF = [ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD, ROLES.EMPLOYEE];

const meetingReadAuth = [...STAFF.map((r) => r), ROLES.CLIENT];
const meetingReadMiddlewares = [authorize(...meetingReadAuth), attachClientProfile];

router.use(verifyToken);

router.get(
  '/',
  ...meetingReadMiddlewares,
  validateQuery(meetingsQuerySchema),
  meetingController.list,
);

// Employees can't schedule; they ask an admin/manager, who gets a notification that opens a filled-in form.
const requestLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  keyGenerator: (req) => String(req.user._id),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Try again in a minute.' },
});
router.post(
  '/request',
  authorize(ROLES.EMPLOYEE),
  requestLimiter,
  validate(requestMeetingSchema),
  meetingController.request,
);

router.get(
  '/:id',
  ...meetingReadMiddlewares,
  meetingController.getById,
);

router.post(
  '/',
  authorize(...STAFF.slice(0, 3), ROLES.CLIENT),
  attachClientProfile,
  validate(createMeetingSchema),
  meetingController.create,
);

router.patch(
  '/:id',
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD),
  validate(updateMeetingSchema),
  meetingController.update,
);

router.patch(
  '/:id/notes',
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD, ROLES.EMPLOYEE),
  validate(meetingNotesSchema),
  meetingController.updateNotes,
);

router.post(
  '/:id/action-items',
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD, ROLES.EMPLOYEE),
  validate(addActionItemSchema),
  meetingController.addActionItem,
);

router.patch(
  '/:id/action-items/:itemId',
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD, ROLES.EMPLOYEE),
  validate(updateActionItemSchema),
  meetingController.updateActionItem,
);

router.delete(
  '/:id/action-items/:itemId',
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD, ROLES.EMPLOYEE),
  meetingController.removeActionItem,
);

router.post(
  '/:id/action-items/:itemId/convert',
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD),
  validate(convertActionItemSchema),
  meetingController.convertActionItem,
);

router.post(
  '/generate-link',
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD),
  validate(generateLinkSchema),
  meetingController.generateLink,
);

router.post(
  '/:id/regenerate-meet-link',
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD),
  meetingController.regenerateMeetLink,
);

router.delete(
  '/:id',
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.CLIENT),
  attachClientProfile,
  meetingController.remove,
);

export default router;
