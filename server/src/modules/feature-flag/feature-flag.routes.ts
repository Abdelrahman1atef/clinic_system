import { Router } from 'express';
import * as controller from './feature-flag.controller';
import { validateRemoveOverride, validateSetFlag, validateSetOverride } from './feature-flag.validator';
import { requireStepUp } from '../../middleware/step-up.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import { authenticatePlatform } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';

/**
 * 028 (contracts/platform-api.md *Features and flags*, FR-024–FR-025): the global switches (read with `plans:read`, written
 * with `features:write` plus a fresh code) and a clinic's own switch with a reason and an end date.
 */
const router = Router({ caseSensitive: true });

router.get('/feature-flags', authenticatePlatform, requirePlatformPermission('plans:read'), controller.list);
router.put('/feature-flags/:key', authenticatePlatform, requirePlatformPermission('features:write'), requireStepUp, validateSetFlag, validateRequest, controller.setFlag);
router.put('/tenants/:id/features/:key', authenticatePlatform, requirePlatformPermission('features:write'), requireStepUp, validateSetOverride, validateRequest, controller.setOverride);
router.delete('/tenants/:id/features/:key', authenticatePlatform, requirePlatformPermission('features:write'), requireStepUp, validateRemoveOverride, validateRequest, controller.removeOverride);

export default router;
