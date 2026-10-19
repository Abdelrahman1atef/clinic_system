import { Router } from 'express';
import type { NextFunction, Response } from 'express';
import * as controller from './platform-tenant.controller';
import { validateCreateTenant, validateExtendTrial, validateAuditPage, validateLifecycle, validateListTenants, validateTenantId, validateUsageRange } from './platform-tenant.validator';
import { validateAssignPlan } from '../plan/plan.validator';
import { requireStepUp } from '../../middleware/step-up.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import { authenticatePlatform, type PlatformRequest } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';
import { errorResponse } from '../../utils/response';
import { platformCan } from '../../config/platform-permissions';

/**
 * 027 (contracts/platform-api.md *Operate*): the operator's read routes. Mounted at the platform root, so the paths are
 * `/overview` and `/tenants…`. Lifecycle, channel, creation and support routes join in later stories.
 */
const router = Router({ caseSensitive: true });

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
router.get('/tenants/:id/features', authenticatePlatform, requirePlatformPermission('tenants:read'), validateTenantId, validateRequest, controller.getFeatures);
router.get('/tenants/:id/usage', authenticatePlatform, requirePlatformPermission('tenants:read'), validateUsageRange, validateRequest, controller.getUsage);
router.get('/tenants/:id/status-history', authenticatePlatform, requirePlatformPermission('tenants:read'), validateTenantId, validateRequest, controller.getStatusHistory);
router.get('/tenants/:id/audit-logs', authenticatePlatform, requirePlatformPermission('audit:read'), validateAuditPage, validateRequest, controller.getAuditLogs);

router.post('/tenants', authenticatePlatform, requirePlatformPermission('tenants:create'), requireStepUp, validateCreateTenant, validateRequest, controller.create);

// The lifecycle (MVP v1.22 §25 P10–P14): each needs a fresh code (step-up) and a reason. Reactivating a cancelled clinic
// additionally needs `tenants:cancel` — checked by the service, since the route cannot know the current status.
router.post('/tenants/:id/suspend', authenticatePlatform, requirePlatformPermission('tenants:suspend'), requireStepUp, validateLifecycle, validateRequest, controller.lifecycle('suspend'));
router.post('/tenants/:id/reactivate', authenticatePlatform, requirePlatformPermission('tenants:suspend'), requireStepUp, validateLifecycle, validateRequest, controller.lifecycle('reactivate'));
router.post('/tenants/:id/cancel', authenticatePlatform, requirePlatformPermission('tenants:cancel'), requireStepUp, validateLifecycle, validateRequest, controller.lifecycle('cancel'));

// 028 (US3): assign a plan - `tenants:plan`, a fresh code and a reason.
router.put('/tenants/:id/plan', authenticatePlatform, requirePlatformPermission('tenants:plan'), requireStepUp, validateAssignPlan, validateRequest, controller.assignPlan);

// 028 (US6): extend a trial (`tenants:trial`, reason) and activate a clinic on a plan (`tenants:activate`, fresh code, reason).
router.post('/tenants/:id/extend-trial', authenticatePlatform, requirePlatformPermission('tenants:trial'), validateExtendTrial, validateRequest, controller.extendTrial);
router.post('/tenants/:id/activate', authenticatePlatform, requirePlatformPermission('tenants:activate'), requireStepUp, validateAssignPlan, validateRequest, controller.activate);

export default router;
