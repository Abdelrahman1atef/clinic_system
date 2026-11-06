import type { NextFunction, Response } from 'express';
import { errorResponse } from '../utils/response';
import { platformCan, type PlatformPermission } from '../config/platform-permissions';
import type { PlatformRequest } from './platform-auth.middleware';

/** G13: the key a platform gate asks for, readable without running it (the OpenAPI document lists it as `x-required-permissions`). Metadata only. */
export const PLATFORM_PERMISSION = Symbol.for('clinic.platform-permission');

/** 027 (contracts/platform-matrix.md): 403 `errors.platform_forbidden` unless the administrator's role holds the key. */
export const requirePlatformPermission = (permission: PlatformPermission) =>
  Object.assign(
    (req: PlatformRequest, res: Response, next: NextFunction) => {
      if (!req.platformAdmin) return errorResponse(res, 401, 'errors.platform_unauthorized');
      if (!platformCan(req.platformAdmin.role, permission)) return errorResponse(res, 403, 'errors.platform_forbidden');
      return next();
    },
    { [PLATFORM_PERMISSION]: permission }
  );
