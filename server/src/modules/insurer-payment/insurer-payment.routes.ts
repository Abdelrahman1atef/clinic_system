import { Router } from 'express';
import { createInsurerPayment, getReceivables, listInsurerPayments } from './insurer-payment.controller';
import { validateCreateInsurerPayment, validateListInsurerPayments, validateReceivables } from './insurer-payment.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';

/** The contract names 422 for field errors. */
const validate422 = validateRequestWith(422);

/** Mounted at /api/v1/insurer-payments (022 US8, MVP v1.17 §12 rules 18, 22, §20 *Invoices*). */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('invoices', 'read'), validateListInsurerPayments, validate422, listInsurerPayments);
router.post('/', requirePermission('invoices', 'update'), validateCreateInsurerPayment, validate422, createInsurerPayment);

/** Mounted at /api/v1/insurance-companies/:id/receivables, before the insurance-company router (as the intake routes are). */
export const companyReceivableRoutes = Router({ mergeParams: true, caseSensitive: true });
companyReceivableRoutes.use(authenticate);
companyReceivableRoutes.get('/', requirePermission('invoices', 'read'), validateReceivables, validate422, getReceivables);

export default router;
