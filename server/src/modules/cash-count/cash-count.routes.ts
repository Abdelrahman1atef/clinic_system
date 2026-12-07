import { Router } from 'express';
import * as c from './cash-count.controller';
import { validateCount, validateHandoverCorrection, validateId, validateList, validatePosition, validateReview, validateVoid } from './cash-count.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';

/** Field errors answer 422 on clinic routes. */
const validate422 = validateRequestWith(422);

/**
 * v1.63.13 (MVP §12 rule 47, §20 *Cash counts*): the cash position of a cashier, mounted at /api/v1/billing/cash-position (before the billing router) - Cash Counts Read ((a): one's own).
 */
export const cashPositionRoutes = Router({ caseSensitive: true });
cashPositionRoutes.use(authenticate);
cashPositionRoutes.get('/', requirePermission('cash_counts', 'read'), validatePosition, validate422, c.getPosition);

/** Mounted at /api/v1/cash-counts: read, record, review, void. */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('cash_counts', 'read'), validateList, validate422, c.list);
router.post('/', requirePermission('cash_counts', 'record'), validateCount, validate422, c.count);
router.post('/handovers/:id/corrections', requirePermission('cash_counts', 'review'), validateHandoverCorrection, validate422, c.correctHandover);
router.get('/:id', requirePermission('cash_counts', 'read'), validateId, validate422, c.getOne);
router.post('/:id/review', requirePermission('cash_counts', 'review'), validateReview, validate422, c.review);
router.post('/:id/void', requirePermission('cash_counts', 'void'), validateVoid, validate422, c.voidCount);

export default router;
