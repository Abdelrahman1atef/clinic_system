import { Router } from 'express';
import * as controller from './platform-billing.controller';
import {
  validateBankTransfer, validateChangePlan, validateId, validateListInvoices, validateListSubscriptions, validateMarkPaid, validateReasonOnly, validateRefund, validateRevenue,
} from './platform-billing.validator';
import { authenticatePlatform } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';
import { requireStepUp } from '../../middleware/step-up.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/**
 * 032 (MVP v1.27 §25 part 3, rule B19; contracts/platform-api.md): the console's *Subscriptions and invoices*. Reads need
 * `billing:read`; changes `billing:write` and a reason; a refund `billing:refund` and a fresh code (step-up). Every
 * request is recorded in the platform audit log (`billing.*`, platform-audit.registry.ts).
 */
const router = Router({ caseSensitive: true });
const read = [authenticatePlatform, requirePlatformPermission('billing:read')];
const write = [authenticatePlatform, requirePlatformPermission('billing:write')];

router.get('/subscriptions', ...read, validateListSubscriptions, validateRequest, controller.listSubscriptions);
router.get('/subscriptions/:id', ...read, validateId, validateRequest, controller.getSubscription);
router.post('/subscriptions/:id/change-plan', ...write, validateChangePlan, validateRequest, controller.changePlan);
router.post('/subscriptions/:id/retry', ...write, validateReasonOnly, validateRequest, controller.retry);
router.put('/tenants/:id/subscription', ...write, validateBankTransfer, validateRequest, controller.setBankTransfer);

router.get('/platform-invoices', ...read, validateListInvoices, validateRequest, controller.listInvoices);
router.get('/platform-invoices/:id', ...read, validateId, validateRequest, controller.getInvoice);
router.post('/platform-invoices/:id/mark-paid', ...write, validateMarkPaid, validateRequest, controller.markPaid);
router.post('/platform-invoices/:id/void', ...write, validateReasonOnly, validateRequest, controller.voidInvoice);
router.post('/platform-invoices/:id/resend', ...write, validateReasonOnly, validateRequest, controller.resend);
router.post('/platform-invoices/:id/einvoice-retry', ...write, validateReasonOnly, validateRequest, controller.retryEInvoice);

router.post('/platform-payments/:id/refund', authenticatePlatform, requirePlatformPermission('billing:refund'), requireStepUp, validateRefund, validateRequest, controller.refund);

// 032 US7 (rule B20): revenue — owner and finance.
router.get('/revenue', authenticatePlatform, requirePlatformPermission('revenue:read'), validateRevenue, validateRequest, controller.revenue);
router.get('/revenue/export', authenticatePlatform, requirePlatformPermission('revenue:read'), validateRevenue, validateRequest, controller.revenueExport);

export default router;
