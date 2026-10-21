import { Router } from 'express';
import * as controller from './platform-support.controller';
import { validateSearch, validateSupportAction, validateFactorReset } from './platform-support.validator';
import { requireStepUp } from '../../middleware/step-up.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import { authenticatePlatform } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';

/** 027 US9 (MVP v1.22 §25 P28): support for a locked-out user — search, reset link, unlock, end sessions. */
const router = Router({ caseSensitive: true });

router.get('/staff', authenticatePlatform, requirePlatformPermission('support:act'), validateSearch, validateRequest, controller.search);
for (const action of ['reset-link', 'unlock', 'revoke-sessions'] as const) {
  router.post(`/staff/:userId/${action}`, authenticatePlatform, requirePlatformPermission('support:act'), requireStepUp, validateSupportAction, validateRequest, controller.act(action));
}


// 028 (MVP v1.23 §6 rule 22, FR-035): clears a clinic user's second factor — support and owners, a reason and a fresh code.
router.post('/tenants/:id/users/:userId/factor-reset', authenticatePlatform, requirePlatformPermission('staff:factor_reset'), requireStepUp, validateFactorReset, validateRequest, controller.factorReset);

export default router;
