import { Router } from 'express';
import { getCashSummary, getProviderIncome } from './billing.controller';
import { validateCashSummary, validateProviderIncome } from './billing.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';

/** The contract names 422 for field errors. */
const validate422 = validateRequestWith(422);

/** Mounted at /api/v1/billing (022 US9-US10, MVP v1.17 §12 rule 23, §20 *Payments* / *Invoices*). */
const router = Router();
router.use(authenticate);
router.get('/cash-summary', requirePermission('payments', 'read'), validateCashSummary, validate422, getCashSummary);
router.get('/provider-income', requirePermission('invoices', 'read'), validateProviderIncome, validate422, getProviderIncome);

export default router;
