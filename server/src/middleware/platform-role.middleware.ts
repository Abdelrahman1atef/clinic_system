import type { NextFunction, Response } from 'express';
import { errorResponse } from '../utils/response';
import { platformCan, type PlatformPermission } from '../config/platform-permissions';
import type { PlatformRequest } from './platform-auth.middleware';

/** 027 (contracts/platform-matrix.md): 403 `errors.platform_forbidden` unless the administrator's role holds the key. */
export const requirePlatformPermission = (permission: PlatformPermission) => (req: PlatformRequest, res: Response, next: NextFunction) => {
  if (!req.platformAdmin) return errorResponse(res, 401, 'errors.platform_unauthorized');
  if (!platformCan(req.platformAdmin.role, permission)) return errorResponse(res, 403, 'errors.platform_forbidden');
  return next();
};
