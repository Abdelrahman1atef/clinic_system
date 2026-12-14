import { Router } from 'express';
import { adjudicateInsurerDenial, approveAdjudicationRequest, approveAllocationRequest, approveReversalRequest, createInsurerPayment, getReceivables, listAdjudicationRequests, listAllocationRequests, listInsurerAdjudications, listInsurerPayments, listReversalRequests, rejectAdjudicationRequest, rejectAllocationRequest, rejectReversalRequest, reverseInsurerPayment, submitAdjudicationRequest, submitAllocationRequest, submitReversalRequest, withdrawAdjudicationRequest, withdrawAllocationRequest, withdrawReversalRequest } from './insurer-payment.controller';
import { validateAdjudicateDenial, validateAllocationDecision, validateCreateInsurerPayment, validateInsurerAdjudicationRequest, validateInsurerAllocationRequest, validateInsurerReversalRequest, validateListInsurerPayments, validateReceivables, validateReverseInsurerPayment } from './insurer-payment.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission, requirePermissions } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';

/** The contract names 422 for field errors. */
const validate422 = validateRequestWith(422);

/**
 * Mounted at /api/v1/insurer-payments (022 US8, MVP v1.17 §12 rules 18, 22, §20 *Invoices*). 050 (MVP v1.48 §12 rule 22, §20):
 * the list is Income Read (never the Receptionist); recording one stays Invoices Update.
 */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/adjudication-requests/mine', requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_request']), listAdjudicationRequests);
router.get('/adjudication-requests', requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_decide']), listAdjudicationRequests);
router.post('/adjudication-requests/:requestId/approve', requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_decide']), validateAllocationDecision, validate422, approveAdjudicationRequest);
router.post('/adjudication-requests/:requestId/reject', requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_decide']), validateAllocationDecision, validate422, rejectAdjudicationRequest);
router.post('/adjudication-requests/:requestId/withdraw', requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_request']), validateAllocationDecision, validate422, withdrawAdjudicationRequest);
router.post('/:invoiceId/adjudication-requests', requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_request']), validateInsurerAdjudicationRequest, validate422, submitAdjudicationRequest);
router.get('/allocation-requests/mine', requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_request']), listAllocationRequests);
router.get('/allocation-requests', requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_decide']), listAllocationRequests);
router.post('/allocation-requests/:requestId/approve', requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_decide']), validateAllocationDecision, validate422, approveAllocationRequest);
router.post('/allocation-requests/:requestId/reject', requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_decide']), validateAllocationDecision, validate422, rejectAllocationRequest);
router.post('/allocation-requests/:requestId/withdraw', requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_request']), validateAllocationDecision, validate422, withdrawAllocationRequest);
router.post('/:id/allocation-requests', requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_request']), validateInsurerAllocationRequest, validate422, submitAllocationRequest);
router.get('/reversal-requests/mine', requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_request']), listReversalRequests);
router.get('/reversal-requests', requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_decide']), listReversalRequests);
router.post('/reversal-requests/:requestId/approve', requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_decide']), validateAllocationDecision, validate422, approveReversalRequest);
router.post('/reversal-requests/:requestId/reject', requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_decide']), validateAllocationDecision, validate422, rejectReversalRequest);
router.post('/reversal-requests/:requestId/withdraw', requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_request']), validateAllocationDecision, validate422, withdrawReversalRequest);
router.post('/:id/reversal-requests', requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_request']), validateInsurerReversalRequest, validate422, submitReversalRequest);
router.get('/', requirePermission('income', 'read'), validateListInsurerPayments, validate422, listInsurerPayments);
router.post('/', requirePermission('invoices', 'update'), validateCreateInsurerPayment, validate422, createInsurerPayment);
// Audit C5-17 (D15): a reversal with a reason - never a delete.
router.post('/:id/reverse', requirePermission('invoices', 'update'), validateReverseInsurerPayment, validate422, reverseInsurerPayment);
router.post('/adjudications/:invoiceId', requirePermission('invoices', 'update'), validateAdjudicateDenial, validate422, adjudicateInsurerDenial);
router.get('/adjudications', requirePermission('invoices', 'read'), listInsurerAdjudications);

/**
 * Mounted at /api/v1/insurance-companies/:id/receivables, before the insurance-company router (as the intake routes are).
 * 050 (MVP v1.48 §12 rule 22): Income Read — a doctor's (a) the receivables of their attributed invoices.
 */
export const companyReceivableRoutes = Router({ mergeParams: true, caseSensitive: true });
companyReceivableRoutes.use(authenticate);
companyReceivableRoutes.get('/', requirePermission('income', 'read'), validateReceivables, validate422, getReceivables);

export default router;
