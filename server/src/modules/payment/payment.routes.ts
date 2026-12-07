import { Router } from 'express';
import { approveRefundRequest, createPayment, declineRefundRequest, getTicket, listMyRefundRequests, listPayments, listRefundRequests, refundPayment, withdrawRefundRequest } from './payment.controller';
import { validateCreatePayment, validateListPayments, validateRefundPayment, validateRefundRequestId, validateTicket } from './payment.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission, requirePermissions } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';

/** The contract names 422 for field errors. */
const validate422 = validateRequestWith(422);

/** Mounted at /api/v1/payments (022, MVP v1.17 §12 rules 18-19, §20 *Payments*). */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('payments', 'read'), validateListPayments, validate422, listPayments);
router.get('/refund-requests', requirePermissions(['payments', 'refund'], ['care_episodes', 'financial_decide']), validate422, listRefundRequests);
router.get('/refund-requests/mine', requirePermission('payments', 'refund'), validate422, listMyRefundRequests);
router.post('/refund-requests/:id/approve', requirePermissions(['payments', 'refund'], ['care_episodes', 'financial_decide']), validateRefundRequestId, validate422, approveRefundRequest);
router.post('/refund-requests/:id/decline', requirePermissions(['payments', 'refund'], ['care_episodes', 'financial_decide']), validateRefundRequestId, validate422, declineRefundRequest);
router.post('/refund-requests/:id/withdraw', requirePermission('payments', 'refund'), validateRefundRequestId, validate422, withdrawRefundRequest);
// v1.63.12 (MVP §12 rule 46): the data of the 80 mm collection ticket of one payment.
router.get('/:id/ticket', requirePermission('payments', 'read'), validateTicket, validate422, getTicket);
router.post('/:id/refund', requirePermission('payments', 'refund'), validateRefundPayment, validate422, refundPayment);

/** Mounted at /api/v1/invoices/:id/payments, before the invoice router. */
export const invoicePaymentRoutes = Router({ mergeParams: true, caseSensitive: true });
invoicePaymentRoutes.use(authenticate);
invoicePaymentRoutes.post('/', requirePermission('payments', 'create'), validateCreatePayment, validate422, createPayment);

export default router;
