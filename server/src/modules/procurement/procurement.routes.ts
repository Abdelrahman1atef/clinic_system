import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';
import {
  approveRevision, cancelRequest, commitOrder, compareQuotes, createOrder, createRequest, getOrder, getRequest, listOrders, listRequests, recordQuote,
  startRevision, submitRequest,
} from './procurement.controller';
import {
  validateApproveRevision, validateCompare, validateCreateOrder, validateCreateRequest, validateListOrders, validateListRequests, validateOrderId,
  validateRecordQuote, validateRequestId, validateStartRevision,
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
// Awarding a quote and creating the order is one step: the request is locked, the order and revision 1 are written, and the
// request records which quote it was awarded - all in one transaction, so a second call is refused rather than duplicated.
router.post('/requests/:id/order', requirePermission('procurement', 'prepare'), validateCreateOrder, validate422, createOrder);
router.get('/requests/:id/quotes/comparison', requirePermission('procurement', 'read'), validateCompare, validate422, compareQuotes);
// A mistaken request can be closed before it becomes an order. Once it has one, the order is the document that carries the
// commitment and this path refuses - cancelling the order is its own task (WP-18 T112), not something this route guesses at.
router.post('/requests/:id/cancel', requirePermission('procurement', 'prepare'), validateRequestId, validate422, cancelRequest);

// The read path an order never had. Without it an order could be created and then never opened again: `findOrder` returns the
// newest revision's number and total and no line at all, which is enough for a guard and not enough for a person.
router.get('/orders', requirePermission('procurement', 'read'), validateListOrders, validate422, listOrders);
router.get('/orders/:id', requirePermission('procurement', 'read'), validateOrderId, validate422, getOrder);

router.post('/orders/:id/revisions', requirePermission('procurement', 'prepare'), validateStartRevision, validate422, startRevision);
router.post('/orders/:id/approval', requirePermission('procurement', 'prepare'), validateApproveRevision, validate422, approveRevision);
router.post('/orders/:id/commit', requirePermission('procurement', 'prepare'), validateOrderId, validate422, commitOrder);

export default router;
