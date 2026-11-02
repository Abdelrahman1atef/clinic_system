import { Router } from 'express';
import * as c from './additional-cost.controller';
import { validateConsent, validateDecision, validatePlanId, validateQueue, validateRequestCost, validateWithdraw } from './additional-cost.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requireAnyPermission, requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';

/** Field errors answer 422 on clinic routes. */
const validate422 = validateRequestWith(422);

/**
 * 058 (MVP v1.58 §20): `additional_costs` request / record_consent / approve / read. Mounted at /api/v1/treatment-plans/:id/additional-costs
 * (before the plan router, as the plan invoices are) and /api/v1/additional-costs.
 */
export const planAdditionalCostRoutes = Router({ mergeParams: true, caseSensitive: true });
planAdditionalCostRoutes.use(authenticate);
planAdditionalCostRoutes.get('/', requirePermission('additional_costs', 'read'), validatePlanId, validate422, c.listForPlan);
planAdditionalCostRoutes.post('/', requirePermission('additional_costs', 'request'), validateRequestCost, validate422, c.requestCost);

const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requireAnyPermission(['additional_costs', 'approve'], ['additional_costs', 'record_consent']), validateQueue, validate422, c.queue);
router.post('/:id/consent', requirePermission('additional_costs', 'record_consent'), validateConsent, validate422, c.recordConsent);
router.post('/:id/decision', requirePermission('additional_costs', 'approve'), validateDecision, validate422, c.decide);
router.post('/:id/withdraw', requirePermission('additional_costs', 'request'), validateWithdraw, validate422, c.withdraw);

export default router;
