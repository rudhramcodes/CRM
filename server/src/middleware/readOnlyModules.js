import ApiError from '../utils/ApiError.js';
import { ROLES } from '../constants/index.js';

// Plain employees reach a module only through a read-only grant; managers and up use it fully.
export const requireEmployeeGrant = (module) => (req, _res, next) => {
  if (req.user.role === ROLES.EMPLOYEE && !req.user.readOnlyModules?.includes(module)) {
    return next(ApiError.forbidden(`You don't have access to ${module}`));
  }
  next();
};

export const restrictReadOnlyModule = (module) => (req, _res, next) => {
  if (
    !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
    req.user.readOnlyModules?.includes(module)
  ) {
    return next(ApiError.forbidden(`You have read-only access to ${module}`));
  }
  next();
};
