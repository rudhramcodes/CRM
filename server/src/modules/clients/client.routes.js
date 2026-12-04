import { Router } from 'express';
import * as clientController from './client.controller.js';
import validate, { validateQuery } from '../../middleware/validate.js';
import { verifyToken, authorize } from '../../middleware/auth.js';
import { requireEmployeeGrant, restrictReadOnlyModule } from '../../middleware/readOnlyModules.js';
import { attachClientProfile } from '../../middleware/clientPortal.js';
import { ROLES } from '../../constants/index.js';
import {
  createClientSchema,
  updateClientSchema,
  clientsQuerySchema,
} from './client.validation.js';

const router = Router();

router.use(verifyToken);
// Plain employees reach clients only through a read-only grant, as with leads (the apps' menus use the same rule).
router.use(requireEmployeeGrant('clients'));
router.use(restrictReadOnlyModule('clients'));

router.get('/stats', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD, ROLES.EMPLOYEE), clientController.stats);

router.get(
  '/me',
  authorize(ROLES.CLIENT),
  attachClientProfile,
  clientController.getMyProfile,
);

router.get(
  '/',
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD, ROLES.EMPLOYEE),
  validateQuery(clientsQuerySchema),
  clientController.list,
);

router.get(
  '/:id',
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD, ROLES.EMPLOYEE),
  clientController.getById,
);

router.post(
  '/convert/:leadId',
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD),
  clientController.convertFromLead,
);

router.post(
  '/',
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD),
  validate(createClientSchema),
  clientController.create,
);

router.patch(
  '/:id',
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD),
  validate(updateClientSchema),
  clientController.update,
);

router.delete(
  '/:id',
  authorize(ROLES.SUPER_ADMIN),
  clientController.remove,
);

router.post(
  '/:id/restore',
  authorize(ROLES.SUPER_ADMIN),
  clientController.restore,
);

export default router;
