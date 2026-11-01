import { Router } from 'express';
import { createInsurerPayment, getReceivables, listInsurerPayments, reverseInsurerPayment } from './insurer-payment.controller';
import { validateCreateInsurerPayment, validateListInsurerPayments, validateReceivables, validateReverseInsurerPayment } from './insurer-payment.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';

/** The contract names 422 for field errors. */
const validate422 = validateRequestWith(422);

/**
 * Mounted at /api/v1/insurer-payments (022 US8, MVP v1.17 §12 rules 18, 22, §20 *Invoices*). 050 (MVP v1.48 §12 rule 22, §20):
 * the list is Income Read (never the Receptionist); recording one stays Invoices Update.
 */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('income', 'read'), validateListInsurerPayments, validate422, listInsurerPayments);
router.post('/', requirePermission('invoices', 'update'), validateCreateInsurerPayment, validate422, createInsurerPayment);
// Audit C5-17 (D15): a reversal with a reason - never a delete.
router.post('/:id/reverse', requirePermission('invoices', 'update'), validateReverseInsurerPayment, validate422, reverseInsurerPayment);

/**
 * Mounted at /api/v1/insurance-companies/:id/receivables, before the insurance-company router (as the intake routes are).
 * 050 (MVP v1.48 §12 rule 22): Income Read — a doctor's (a) the receivables of their attributed invoices.
 */
export const companyReceivableRoutes = Router({ mergeParams: true, caseSensitive: true });
companyReceivableRoutes.use(authenticate);
companyReceivableRoutes.get('/', requirePermission('income', 'read'), validateReceivables, validate422, getReceivables);

export default router;
