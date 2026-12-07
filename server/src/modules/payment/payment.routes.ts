import { Router } from 'express';
import { applyPatientAdvance, createPayment, createPatientAdvance, getTicket, listPayments, listPatientAdvances, refundPatientAdvance, reversePatientAdvance, refundPayment } from './payment.controller';
import { validateAdvanceApplication, validateAdvanceRefund, validateAdvanceReversal, validateCreatePayment, validateListPayments, validatePatientAdvance, validateRefundPayment, validateTicket } from './payment.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';

/** The contract names 422 for field errors. */
const validate422 = validateRequestWith(422);

/** Mounted at /api/v1/payments (022, MVP v1.17 §12 rules 18-19, §20 *Payments*). */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('payments', 'read'), validateListPayments, validate422, listPayments);
router.get('/advances', requirePermission('payments', 'read'), validateListPayments, validate422, listPatientAdvances);
router.post('/advances/:patientId', requirePermission('payments', 'create'), validatePatientAdvance, validate422, createPatientAdvance);
router.post('/advances/:id/applications', requirePermission('payments', 'create'), validateAdvanceApplication, validate422, applyPatientAdvance);
router.post('/advances/:id/refunds', requirePermission('payments', 'refund'), validateAdvanceRefund, validate422, refundPatientAdvance);
router.post('/advances/:id/reversals', requirePermission('payments', 'refund'), validateAdvanceReversal, validate422, reversePatientAdvance);
// v1.63.12 (MVP §12 rule 46): the data of the 80 mm collection ticket of one payment.
router.get('/:id/ticket', requirePermission('payments', 'read'), validateTicket, validate422, getTicket);
router.post('/:id/refund', requirePermission('payments', 'refund'), validateRefundPayment, validate422, refundPayment);

/** Mounted at /api/v1/invoices/:id/payments, before the invoice router. */
export const invoicePaymentRoutes = Router({ mergeParams: true, caseSensitive: true });
invoicePaymentRoutes.use(authenticate);
invoicePaymentRoutes.post('/', requirePermission('payments', 'create'), validateCreatePayment, validate422, createPayment);

export default router;
