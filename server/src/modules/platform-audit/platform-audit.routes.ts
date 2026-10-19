import { Router } from 'express';
import type { NextFunction, Response } from 'express';
import * as controller from './platform-audit.controller';
import { validateListAuditLogs } from './platform-audit.validator';
import { validateRequest } from '../../middleware/validate.middleware';
import { authenticatePlatform, type PlatformRequest } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';
import { requireStepUp } from '../../middleware/step-up.middleware';
import { errorResponse } from '../../utils/response';
import { platformCan } from '../../config/platform-permissions';

const router = Router({ caseSensitive: true });

/** The CSV form of the list needs `audit:export` (owners) and a fresh code; the JSON form only `audit:read`. */
const csvGuard = (req: PlatformRequest, res: Response, next: NextFunction) => {
  if (req.query.format !== 'csv') return next();
  if (!req.platformAdmin || !platformCan(req.platformAdmin.role, 'audit:export')) return errorResponse(res, 403, 'errors.platform_forbidden');
  return requireStepUp(req, res, next);
};

router.get('/', authenticatePlatform, requirePlatformPermission('audit:read'), csvGuard, validateListAuditLogs, validateRequest, controller.listAuditLogs);

export default router;
