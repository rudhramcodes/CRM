import jwt from 'jsonwebtoken';
import config from '../config/index.js';
import ApiError from '../utils/ApiError.js';
import User from '../modules/auth/auth.model.js';

export const verifyToken = async (req, _res, next) => {
  try {
    const token =
      req.cookies?.accessToken ||
      (req.headers.authorization?.startsWith('Bearer ')
        ? req.headers.authorization.split(' ')[1]
        : null);

    if (!token) {
      throw ApiError.unauthorized('Access token is required');
    }

    const decoded = jwt.verify(token, config.jwt.secret);
    const user = await User.findById(decoded.userId).select('-password -refreshTokens');

    if (!user) {
      throw ApiError.unauthorized('User not found');
    }
    // A deactivated account stops working at once, not when its token expires. Client accounts too: the portal is gone.
    if (user.isActive === false || user.role === 'client') throw ApiError.unauthorized('This account has been deactivated');

    req.user = user;
    next();
  } catch (error) {
    if (error instanceof ApiError) {
      next(error);
    } else if (error.name === 'JsonWebTokenError') {
      next(ApiError.unauthorized('Invalid access token'));
    } else if (error.name === 'TokenExpiredError') {
      next(ApiError.unauthorized('Access token expired'));
    } else {
      next(error);
    }
  }
};

export const authorize = (...roles) => {
  return (req, _res, next) => {
    if (!req.user) {
      return next(ApiError.unauthorized('Authentication required'));
    }
    // HR is staff: it gets in wherever employees do; routes add 'hr' themselves for more.
    const ok = roles.includes(req.user.role) || (req.user.role === 'hr' && roles.includes('employee'));
    if (!ok) {
      return next(ApiError.forbidden('You do not have permission to perform this action'));
    }
    next();
  };
};

export const requirePermission = (...permissions) => {
  return (req, _res, next) => {
    if (!req.user) {
      return next(ApiError.unauthorized('Authentication required'));
    }

    const userPermissions = req.user.permissions || [];
    const hasPermission = permissions.some((p) => userPermissions.includes(p));

    // Super admin always has permission
    if (req.user.role === 'super_admin') {
      return next();
    }

    if (!hasPermission) {
      return next(ApiError.forbidden('You do not have permission to perform this action'));
    }

    next();
  };
};
