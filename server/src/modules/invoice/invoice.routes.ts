import { Router } from 'express';
import { body, header, param, query } from 'express-validator';
import './invoice.hooks';
import {
  addItem, cancelInvoice, createCreditNote, createInvoice, createPlanInvoice, deleteItem, getInvoice, getPatientBalance, getPatientCreditNotes, getPlanInvoices, getPatientOutstanding, invoiceForAppointment, invoiceForEncounter, issueInvoice, listCreditNotes, listInvoices, refreshInvoice, updateInvoice, updateItem, visitConsultation,
  sendVisitBill, visitBilling, waiveVisit, creditAndReissue, requestReturn, getStatement, listReturns, listMyReturns, approveReturn, declineReturn, withdrawReturn,
  settleInvoice, listInvoiceDiscounts, listMyInvoiceDiscounts, approveInvoiceDiscount, declineInvoiceDiscount, withdrawInvoiceDiscount,
  requestManualCredit, listManualCreditRequests, listMyManualCreditRequests, approveManualCredit, declineManualCredit, withdrawManualCredit,
  listTargetCreditApplications, listPatientCreditApplications, listMyPatientCreditApplications, authorizePatientCreditApplication, approvePatientCreditApplication,
  declinePatientCreditApplicationTarget, rejectPatientCreditApplication, withdrawPatientCreditApplication,
  listWaiverRequests, listMyWaiverRequests, approveWaiverRequest, declineWaiverRequest, withdrawWaiverRequest,
} from './invoice.controller';
import {
  validateAddItem, validateCancelInvoice, validateCreateCreditNote, validateCreateInvoice, validatePlanInvoice, validatePlanInvoices, validateAppointmentInvoice, validateEncounterInvoice, validateInvoiceId, validatePatientBilling, validateListInvoices, validateUpdateInvoice, validateUpdateItem,
  validateSendBill, validateWaiveVisit, validateCreditAndReissue, validateRequestReturn, validateStatement, validateListReturns, validateReturnQueue, validateApproveReturn, validateDeclineReturn, validateWithdrawReturn,
  validatePatientOutstanding,
} from './invoice.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { ACCESS_GUARD, requireAnyPermission, requirePermission, requirePermissions } from '../../middleware/role.middleware';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import {
  validateSettlement, validateDiscountQueue, validateDiscountApproval, validateDiscountDecline, validateDiscountWithdrawal, validateReturnSettlement,
} from './invoice.settlement.validator';
import { validateRequestWith } from '../../middleware/validate.middleware';
import { reasonText } from '../../shared/validation';

/** The contract names 422 for field errors. */
const validate422 = validateRequestWith(422);

/**
 * Mounted at /api/v1/invoices (022, MVP v1.17 §12 rules 12-24, §20 *Invoices*). Preparing a draft — its lines, header, refresh —
 * and issuing it need Invoices Create (owner decision 2026-10-07: the front desk issues the draft it reviewed, SC-001); cancel and
 * credit notes, which undo billed money, keep Invoices Update.
 */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('invoices', 'read'), validateListInvoices, validate422, listInvoices);
router.post('/', requirePermission('invoices', 'create'), validateCreateInvoice, validate422, createInvoice);
router.get('/:id', requirePermission('invoices', 'read'), validateInvoiceId, validate422, getInvoice);
router.put('/:id', requirePermission('invoices', 'create'), validateUpdateInvoice, validate422, updateInvoice);
router.post('/:id/items', requirePermission('invoices', 'create'), validateAddItem, validate422, addItem);
router.post('/:id/refresh', requirePermission('invoices', 'create'), validateInvoiceId, validate422, refreshInvoice);
router.post('/:id/issue', requirePermission('invoices', 'create'), validateInvoiceId, validate422, issueInvoice);
router.post('/:id/cancel', requirePermission('invoices', 'update'), validateCancelInvoice, validate422, cancelInvoice);
router.get('/:id/credit-notes', requirePermission('invoices', 'read'), validateInvoiceId, validate422, listCreditNotes);
const creditNoteWrite: import('express').RequestHandler = (req, res, next) => {
  const middleware = CARE_EPISODE_POLICY_MODE === 'strict'
    ? req.body?.procedure_id
      ? requirePermission('invoices', 'request_return')
      : requireAnyPermission(['invoices', 'update'], ['care_episodes', 'financial_request'])
    : requirePermission('invoices', 'update');
  return middleware(req, res, next);
};
Object.assign(creditNoteWrite, { [ACCESS_GUARD]: true });
router.post('/:id/credit-notes', creditNoteWrite, validateCreateCreditNote, header('Idempotency-Key').optional().trim().isLength({ min: 8, max: 112 }), validate422, createCreditNote);
router.post('/:id/credit-requests', requirePermission('care_episodes', 'financial_request'),
  validateCreateCreditNote, header('Idempotency-Key').trim().isLength({ min: 8, max: 112 }),
  body('procedure_id').not().exists(), body().custom((value) => value.patient_amount != null || value.insurer_amount != null), validate422, requestManualCredit);
router.post('/:id/settlements', requireAnyPermission(['invoices', 'update'], ['invoices', 'discount']), validateSettlement, validate422, settleInvoice);
// 063: credit what remains and make a new draft with the same lines (the way out of a wrong or ZATCA-refused invoice).
router.post('/:id/credit-and-reissue', requirePermissions(['invoices', 'update'], ['invoices', 'create']), validateCreditAndReissue, validate422, creditAndReissue);

/** Mounted at /api/v1/invoice-items: a draft's lines (Invoices Create, as above). */
export const invoiceItemRoutes = Router({ caseSensitive: true });
invoiceItemRoutes.use(authenticate);
invoiceItemRoutes.put('/:id', requirePermission('invoices', 'create'), validateUpdateItem, validate422, updateItem);
invoiceItemRoutes.delete('/:id', requirePermission('invoices', 'create'), validateInvoiceId, validate422, deleteItem);

/** Mounted at /api/v1/encounters/:encounterId/invoice, before the encounter router (as the intake routes are). */
export const encounterInvoiceRoutes = Router({ mergeParams: true, caseSensitive: true });
encounterInvoiceRoutes.use(authenticate);
encounterInvoiceRoutes.post('/', requirePermission('invoices', 'create'), validateEncounterInvoice, validate422, invoiceForEncounter);

/**
 * Mounted at /api/v1/encounters/:encounterId/consultation, before the encounter router (owner 2026-10-24, MVP v1.38 §12 rule 35): the
 * consultation as one of the visit's services — fee, amount and the invoice that bills it (Invoices Read; a doctor's own visits).
 */
export const encounterConsultationRoutes = Router({ mergeParams: true, caseSensitive: true });
encounterConsultationRoutes.use(authenticate);
encounterConsultationRoutes.get('/', requirePermission('invoices', 'read'), validateEncounterInvoice, validate422, visitConsultation);

/**
 * Mounted at /api/v1/encounters/:encounterId/bill, before the encounter router (052, MVP v1.50 §12 rules 38–39): *Send insurance
 * bill* / *Send cash bill* — the open visit's draft (or a supplementary one) prepared for the desk. Invoices Send (§20 (a): the
 * doctor's own visits, another's 404); self-audited by the invoice service.
 */
export const encounterBillRoutes = Router({ mergeParams: true, caseSensitive: true });
encounterBillRoutes.use(authenticate);
encounterBillRoutes.post('/', requirePermission('invoices', 'send'), validateSendBill, validate422, sendVisitBill);

/**
 * Mounted at /api/v1/encounters/:encounterId/billing, before the encounter router (052, MVP v1.50 §12 rule 35, *Collected by*): the
 * visit's services and the invoices that bill them (Invoices Read; a doctor's own visits; payers' names for Payments Read holders).
 */
export const encounterBillingRoutes = Router({ mergeParams: true, caseSensitive: true });
encounterBillingRoutes.use(authenticate);
encounterBillingRoutes.get('/', requirePermission('invoices', 'read'), validateEncounterInvoice, validate422, visitBilling);

/**
 * Mounted at /api/v1/appointments/:appointmentId/invoice, before the appointments router (037, MVP v1.33 §12 rule 28): the check-in
 * invoice — the consultation paid at reception before the doctor (Invoices Create, the front desk).
 */
export const appointmentInvoiceRoutes = Router({ mergeParams: true, caseSensitive: true });
appointmentInvoiceRoutes.use(authenticate);
appointmentInvoiceRoutes.post('/', requirePermission('invoices', 'create'), validateAppointmentInvoice, validate422, invoiceForAppointment);

/**
 * Mounted at /api/v1/encounters/:encounterId/no-charge, before the encounter router (MVP v1.17 §12 rule 27, revised 2026-10-08):
 * *Mark no charge* — a waiver with a note, Invoices Update (the accounts desk and the managers; never the front desk or a doctor).
 */
export const encounterNoChargeRoutes = Router({ mergeParams: true, caseSensitive: true });
encounterNoChargeRoutes.use(authenticate);
encounterNoChargeRoutes.post('/', requirePermission('invoices', 'update'), validateWaiveVisit, header('Idempotency-Key').optional().trim().isLength({ min: 8, max: 112 }), validate422, waiveVisit);

/**
 * Mounted at /api/v1/patients/:id, before the patient router (as the intake routes are): what the patient owes. Invoices Read
 * (a doctor's is `summary`) — it replaces 021's placeholder, which sat behind Patients Read (MVP v1.17 §12 rule 24).
 */
export const patientBillingRoutes = Router({ mergeParams: true, caseSensitive: true });
patientBillingRoutes.get('/balance', authenticate, requirePermission('invoices', 'read'), validatePatientBilling, validate422, getPatientBalance);
patientBillingRoutes.get('/outstanding', authenticate, requirePermission('invoices', 'read'), validatePatientOutstanding, validate422, getPatientOutstanding);
// 022 review (contracts/ui.md *Hub tab billing*): the credit notes of the patient's invoices.
patientBillingRoutes.get('/credit-notes', authenticate, requirePermission('invoices', 'read'), validatePatientBilling, validate422, getPatientCreditNotes);
// v1.63.11 (MVP §12 rule 45): the account statement by doctor - Invoices Read; a doctor's summary scope gets their own tables only.
patientBillingRoutes.get('/statement', authenticate, requirePermission('invoices', 'read'), validateStatement, validate422, getStatement);

/**
 * Mounted at /api/v1/treatment-plans/:id/invoices, before the treatment-plan router (as the intake routes are): invoicing a plan
 * (Invoices Create) and the plan page's billed / paid / remaining (Invoices Read; a doctor's is `summary`).
 */
export const planInvoiceRoutes = Router({ mergeParams: true, caseSensitive: true });
planInvoiceRoutes.use(authenticate);
planInvoiceRoutes.get('/', requirePermission('invoices', 'read'), validatePlanInvoices, validate422, getPlanInvoices);
planInvoiceRoutes.post('/', requirePermission('invoices', 'create'), validatePlanInvoice, validate422, createPlanInvoice);

/**
 * v1.63.8 (spec §12 rule 44): the return request. Mounted at /api/v1/procedures/:procedureId/return-requests before the procedure router: asking for a billed service to be
 * taken back (Invoices Request return - `own` = the visits the user provides).
 */
export const procedureReturnRoutes = Router({ mergeParams: true, caseSensitive: true });
procedureReturnRoutes.use(authenticate);
procedureReturnRoutes.post('/', requirePermission('invoices', 'request_return'), validateRequestReturn, validate422, requestReturn);

/**
 * Mounted at /api/v1/return-requests: the approver's queue and decision (Invoices Update - the grant that already issues credit notes) and the requester's own list and
 * withdrawal (Invoices Request return).
 */
export const returnRequestRoutes = Router({ caseSensitive: true });
returnRequestRoutes.use(authenticate);
const returnApprover: import('express').RequestHandler = (req, res, next) => {
  const middleware = CARE_EPISODE_POLICY_MODE === 'strict'
    ? requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_decide'])
    : requirePermission('invoices', 'update');
  return middleware(req, res, next);
};
Object.assign(returnApprover, { [ACCESS_GUARD]: true });
returnRequestRoutes.get('/', returnApprover, validateReturnQueue, validate422, listReturns);
returnRequestRoutes.get('/mine', requirePermission('invoices', 'request_return'), validateListReturns, validate422, listMyReturns);
returnRequestRoutes.post('/:id/approve', returnApprover, validateApproveReturn, validateReturnSettlement, validate422, approveReturn);
returnRequestRoutes.post('/:id/decline', returnApprover, validateDeclineReturn, validate422, declineReturn);
returnRequestRoutes.post('/:id/withdraw', requirePermission('invoices', 'request_return'), validateWithdrawReturn, validate422, withdrawReturn);

export const invoiceDiscountRequestRoutes = Router({ caseSensitive: true });
invoiceDiscountRequestRoutes.use(authenticate);
const discountApprover: import('express').RequestHandler = (req, res, next) => {
  const middleware = CARE_EPISODE_POLICY_MODE === 'strict'
    ? requirePermissions(['invoices', 'update'], ['invoices', 'discount'], ['care_episodes', 'financial_decide'])
    : requirePermissions(['invoices', 'update'], ['invoices', 'discount'], ['billing_settings', 'write']);
  return middleware(req, res, next);
};
Object.assign(discountApprover, { [ACCESS_GUARD]: true });
invoiceDiscountRequestRoutes.get('/', discountApprover, validateDiscountQueue, validate422, listInvoiceDiscounts);
invoiceDiscountRequestRoutes.get('/mine', requirePermission('invoices', 'discount'), validateDiscountQueue, validate422, listMyInvoiceDiscounts);
invoiceDiscountRequestRoutes.post('/:id/approve', discountApprover, validateDiscountApproval, validate422, approveInvoiceDiscount);
invoiceDiscountRequestRoutes.post('/:id/decline', discountApprover, validateDiscountDecline, validate422, declineInvoiceDiscount);
invoiceDiscountRequestRoutes.post('/:id/withdraw', requirePermission('invoices', 'discount'), validateDiscountWithdrawal, validate422, withdrawInvoiceDiscount);

export const invoiceCreditRequestRoutes = Router({ caseSensitive: true });
invoiceCreditRequestRoutes.use(authenticate);
const creditApprover: import('express').RequestHandler = requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_decide']);
const creditRequestStatus = query('status').optional().isIn(['pending', 'approved_pending_execution', 'executed', 'rejected', 'withdrawn', 'invalidated', 'expired']);
invoiceCreditRequestRoutes.get('/', creditApprover, creditRequestStatus, validate422, listManualCreditRequests);
invoiceCreditRequestRoutes.get('/mine', requirePermission('care_episodes', 'financial_request'), creditRequestStatus, validate422, listMyManualCreditRequests);
invoiceCreditRequestRoutes.get('/target-applications', requirePermissions(['invoices', 'update'], ['payments', 'create'], ['care_episodes', 'financial_request']), creditRequestStatus, validate422, listTargetCreditApplications);
invoiceCreditRequestRoutes.get('/applications', creditApprover, creditRequestStatus, validate422, listPatientCreditApplications);
invoiceCreditRequestRoutes.get('/my-applications', requirePermission('care_episodes', 'financial_request'), creditRequestStatus, validate422, listMyPatientCreditApplications);
invoiceCreditRequestRoutes.post('/:id/authorize-target', requirePermissions(['invoices', 'update'], ['payments', 'create'], ['care_episodes', 'financial_request']), param('id').isUUID(), validate422, authorizePatientCreditApplication);
invoiceCreditRequestRoutes.post('/:id/approve-application', creditApprover, param('id').isUUID(), body('reason').optional().trim().isLength({ max: 500 }), validate422, approvePatientCreditApplication);
invoiceCreditRequestRoutes.post('/:id/decline-target', requirePermissions(['invoices', 'update'], ['payments', 'create'], ['care_episodes', 'financial_request']), param('id').isUUID(), reasonText('reason'), validate422, declinePatientCreditApplicationTarget);
invoiceCreditRequestRoutes.post('/:id/reject-application', creditApprover, param('id').isUUID(), reasonText('reason'), validate422, rejectPatientCreditApplication);
invoiceCreditRequestRoutes.post('/:id/withdraw-application', requirePermission('care_episodes', 'financial_request'), param('id').isUUID(), validate422, withdrawPatientCreditApplication);
invoiceCreditRequestRoutes.post('/:id/approve', creditApprover, param('id').isUUID(), body('reason').optional().trim().isLength({ max: 500 }), validate422, approveManualCredit);
invoiceCreditRequestRoutes.post('/:id/decline', creditApprover, param('id').isUUID(), reasonText('reason'), validate422, declineManualCredit);
invoiceCreditRequestRoutes.post('/:id/withdraw', requirePermission('care_episodes', 'financial_request'), param('id').isUUID(), validate422, withdrawManualCredit);

export const invoiceWaiverRequestRoutes = Router({ caseSensitive: true });
invoiceWaiverRequestRoutes.use(authenticate);
const waiverApprover = requirePermissions(['invoices', 'update'], ['care_episodes', 'financial_decide']);
const waiverStatus = query('status').optional().isIn(['pending', 'approved_pending_execution', 'executed', 'rejected', 'withdrawn', 'invalidated', 'expired', 'execution_failed']);
invoiceWaiverRequestRoutes.get('/', waiverApprover, waiverStatus, validate422, listWaiverRequests);
invoiceWaiverRequestRoutes.get('/mine', requirePermission('care_episodes', 'financial_request'), waiverStatus, validate422, listMyWaiverRequests);
invoiceWaiverRequestRoutes.post('/:id/approve', waiverApprover, param('id').isUUID(), body('reason').optional().trim().isLength({ max: 500 }), validate422, approveWaiverRequest);
invoiceWaiverRequestRoutes.post('/:id/decline', waiverApprover, param('id').isUUID(), reasonText('reason'), validate422, declineWaiverRequest);
invoiceWaiverRequestRoutes.post('/:id/withdraw', requirePermission('care_episodes', 'financial_request'), param('id').isUUID(), validate422, withdrawWaiverRequest);

export default router;
