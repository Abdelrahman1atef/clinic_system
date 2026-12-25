import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';
import {
  approveRevision, commitOrder, compareQuotes, createRequest, getRequest, listRequests, recordQuote, startRevision, submitRequest,
} from './procurement.controller';
import {
  validateApproveRevision, validateCompare, validateCreateRequest, validateListRequests, validateOrderId, validateRecordQuote,
  validateRequestId, validateStartRevision,
} from './procurement.validator';

/**
 * 079 WP-18 T108/T109: purchasing, mounted at /api/v1/procurement.
 *
 * Guards are the two grants the permission catalogue already has for this capability - `procurement:read` and
 * `procurement:prepare` (permissions.ts:198-199). Approving a revision uses `prepare` for now: OD-24 wants a versioned
 * approval, but a separate `procurement:approve` grant is a change to the permission matrix, which is the owner's decision
 * and not ours to add here. When it lands, only the three approval routes below change.
 */
const validate422 = validateRequestWith(422);

const router = Router({ caseSensitive: true });
router.use(authenticate);

router.get('/requests', requirePermission('procurement', 'read'), validateListRequests, validate422, listRequests);
router.post('/requests', requirePermission('procurement', 'prepare'), validateCreateRequest, validate422, createRequest);
router.get('/requests/:id', requirePermission('procurement', 'read'), validateRequestId, validate422, getRequest);
router.post('/requests/:id/submit', requirePermission('procurement', 'prepare'), validateRequestId, validate422, submitRequest);
router.post('/requests/:id/quotes', requirePermission('procurement', 'prepare'), validateRecordQuote, validate422, recordQuote);
router.get('/requests/:id/quotes/comparison', requirePermission('procurement', 'read'), validateCompare, validate422, compareQuotes);

router.post('/orders/:id/revisions', requirePermission('procurement', 'prepare'), validateStartRevision, validate422, startRevision);
router.post('/orders/:id/approval', requirePermission('procurement', 'prepare'), validateApproveRevision, validate422, approveRevision);
router.post('/orders/:id/commit', requirePermission('procurement', 'prepare'), validateOrderId, validate422, commitOrder);

export default router;
