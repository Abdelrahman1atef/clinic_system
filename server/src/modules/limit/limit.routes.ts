import { Router } from 'express';
import * as controller from './limit.controller';
import { validateEnding, validateRemoveOverride, validateSetOverride, validateTenantLimits } from './limit.validator';
import { requireStepUp } from '../../middleware/step-up.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import { authenticatePlatform } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';

/**
 * 028 (contracts/platform-api.md *Plans*, FR-021): a clinic's limits as the operator sees them — the plan's figures, current
 * usage and the overrides — and the override writes (`tenants:limits` plus a fresh code, a reason and an end date).
 */
const router = Router({ caseSensitive: true });

router.get('/tenants/:id/limits', authenticatePlatform, requirePlatformPermission('tenants:read'), validateTenantLimits, validateRequest, controller.detail);
router.put('/tenants/:id/limits/:limit', authenticatePlatform, requirePlatformPermission('tenants:limits'), requireStepUp, validateSetOverride, validateRequest, controller.setOverride);
router.delete('/tenants/:id/limits/:limit', authenticatePlatform, requirePlatformPermission('tenants:limits'), requireStepUp, validateRemoveOverride, validateRequest, controller.removeOverride);
router.get('/overrides/ending', authenticatePlatform, requirePlatformPermission('tenants:read'), validateEnding, validateRequest, controller.ending);

export default router;
