import { Router } from 'express';
import { getCashSummary, getCollections, getProviderIncome, getToCollect, getVisitsToInvoice } from './billing.controller';
import { validateCashSummary, validateCollections, validateProviderIncome, validateToCollect, validateVisitsToInvoice } from './billing.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission, requirePermissions } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';

/** The contract names 422 for field errors. */
const validate422 = validateRequestWith(422);

/** Mounted at /api/v1/billing (022 US9-US10, MVP v1.17 §12 rule 23, §20 *Payments* / *Invoices* / *Income*). */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/cash-summary', requirePermission('payments', 'read'), validateCashSummary, validate422, getCashSummary);
// 050 (MVP v1.48 §12 rule 37): one person's collections of a local day by the recorded instant — Payments Read ((a): one's own).
router.get('/collections', requirePermission('payments', 'read'), validateCollections, validate422, getCollections);
// 050 (MVP v1.48 §12 rule 25, §20): the doctors' income is Income Read (was Invoices Read) — never the Receptionist.
router.get('/provider-income', requirePermission('income', 'read'), validateProviderIncome, validate422, getProviderIncome);
// MVP v1.17 §12 rule 27 (revised 2026-10-08): the missed-charge control — a list like the invoice list (not recorded as a read).
router.get('/visits-to-invoice', requirePermission('invoices', 'read'), validateVisitsToInvoice, validate422, getVisitsToInvoice);
// 060 (MVP v1.60 §12 rule 40): the desk's bills to collect, any day, in the active branch — Invoices Read + Payments Create.
router.get('/to-collect', requirePermissions(['invoices', 'read'], ['payments', 'create']), validateToCollect, validate422, getToCollect);

export default router;
