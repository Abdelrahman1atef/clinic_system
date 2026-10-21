import { Router } from 'express';
import { createPayment, listPayments, refundPayment } from './payment.controller';
import { validateCreatePayment, validateListPayments, validateRefundPayment } from './payment.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';

/** The contract names 422 for field errors. */
const validate422 = validateRequestWith(422);

/** Mounted at /api/v1/payments (022, MVP v1.17 §12 rules 18-19, §20 *Payments*). */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('payments', 'read'), validateListPayments, validate422, listPayments);
router.post('/:id/refund', requirePermission('payments', 'refund'), validateRefundPayment, validate422, refundPayment);

/** Mounted at /api/v1/invoices/:id/payments, before the invoice router. */
export const invoicePaymentRoutes = Router({ mergeParams: true, caseSensitive: true });
invoicePaymentRoutes.use(authenticate);
invoicePaymentRoutes.post('/', requirePermission('payments', 'create'), validateCreatePayment, validate422, createPayment);

export default router;
