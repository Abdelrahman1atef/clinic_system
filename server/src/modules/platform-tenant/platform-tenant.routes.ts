import { Router } from 'express';
import type { NextFunction, Response } from 'express';
import * as controller from './platform-tenant.controller';
import { validateAuditPage, validateListTenants, validateTenantId, validateUsageRange } from './platform-tenant.validator';
import { validateRequest } from '../../middleware/validate.middleware';
import { authenticatePlatform, type PlatformRequest } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';
import { errorResponse } from '../../utils/response';
import { platformCan } from '../../config/platform-permissions';

/**
 * 027 (contracts/platform-api.md *Operate*): the operator's read routes. Mounted at the platform root, so the paths are
 * `/overview` and `/tenants…`. Lifecycle, channel, creation and support routes join in later stories.
 */
const router = Router();

/** The CSV form of the clinics list needs `tenants:export` on top of `tenants:read`. */
const csvGuard = (req: PlatformRequest, res: Response, next: NextFunction) => {
  if (req.query.format !== 'csv') return next();
  if (!req.platformAdmin || !platformCan(req.platformAdmin.role, 'tenants:export')) return errorResponse(res, 403, 'errors.platform_forbidden');
  return next();
};

router.get('/overview', authenticatePlatform, requirePlatformPermission('overview:read'), controller.overview);
router.get('/tenants', authenticatePlatform, requirePlatformPermission('tenants:read'), csvGuard, validateListTenants, validateRequest, controller.listTenants);
router.get('/tenants/:id', authenticatePlatform, requirePlatformPermission('tenants:read'), validateTenantId, validateRequest, controller.getTenant);
router.get('/tenants/:id/staff', authenticatePlatform, requirePlatformPermission('tenants:read'), validateTenantId, validateRequest, controller.getStaff);
router.get('/tenants/:id/branches', authenticatePlatform, requirePlatformPermission('tenants:read'), validateTenantId, validateRequest, controller.getBranches);
router.get('/tenants/:id/usage', authenticatePlatform, requirePlatformPermission('tenants:read'), validateUsageRange, validateRequest, controller.getUsage);
router.get('/tenants/:id/status-history', authenticatePlatform, requirePlatformPermission('tenants:read'), validateTenantId, validateRequest, controller.getStatusHistory);
router.get('/tenants/:id/audit-logs', authenticatePlatform, requirePlatformPermission('audit:read'), validateAuditPage, validateRequest, controller.getAuditLogs);

export default router;
