import { Router } from 'express';
import * as controller from './plan.controller';
import { validateCreatePlan, validateListPlans, validatePlanId, validateUpdatePlan } from './plan.validator';
import { requireStepUp } from '../../middleware/step-up.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';
import { authenticatePlatform } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';

/**
 * 028 (contracts/platform-api.md *Modules and plans*): the plan catalogue. Reads need `plans:read` (every role), writes
 * `plans:write` (owner) plus a fresh code. Validation answers 422, as the contract names for this family. Assigning a plan
 * to a clinic lives with the clinic routes (`PUT /tenants/:id/plan`, platform-tenant).
 */
const router = Router({ caseSensitive: true });
const invalid = validateRequestWith(422);

router.get('/modules', authenticatePlatform, requirePlatformPermission('plans:read'), controller.listModules);
router.get('/plans', authenticatePlatform, requirePlatformPermission('plans:read'), validateListPlans, invalid, controller.list);
router.post('/plans', authenticatePlatform, requirePlatformPermission('plans:write'), requireStepUp, validateCreatePlan, invalid, controller.create);
router.patch('/plans/:id', authenticatePlatform, requirePlatformPermission('plans:write'), requireStepUp, validateUpdatePlan, invalid, controller.update);
router.post('/plans/:id/retire', authenticatePlatform, requirePlatformPermission('plans:write'), requireStepUp, validatePlanId, invalid, controller.retire);
router.post('/plans/:id/unretire', authenticatePlatform, requirePlatformPermission('plans:write'), requireStepUp, validatePlanId, invalid, controller.unretire);
router.delete('/plans/:id', authenticatePlatform, requirePlatformPermission('plans:write'), requireStepUp, validatePlanId, invalid, controller.remove);

export default router;
