import { clientIp, userAgent } from '../../shared/request-meta';
import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as invoiceService from './invoice.service';
import * as creditService from './invoice.credit';
import * as returnService from './invoice.return';
import type { BillAs } from './invoice.constants';
import { createdResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { resolvedPermission } from '../../middleware/role.middleware';

const actorOf = (req: Request): invoiceService.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

/** A doctor's Invoices Read is `summary`. */
const scopeOf = (req: Request): invoiceService.Scope => (resolvedPermission(req)?.scope === 'summary' ? 'summary' : 'all');

const requestMeta = (req: Request): invoiceService.RequestMeta => {
  return { ip_address: clientIp(req), user_agent: userAgent(req) };
};

const queryOf = <T>(req: Request) => matchedData(req, { locations: ['query'] }) as T;

export const listInvoices = async (req: Request, res: Response) => successResponse(res, await invoiceService.listInvoices(queryOf<invoiceService.ListQuery>(req), actorOf(req), scopeOf(req)));

/** 063: credit all that remains and make a new draft with the same lines. */
export const creditAndReissue = async (req: Request, res: Response) =>
  createdResponse(res, await creditService.creditAndReissue(req.params.id as string, { reason: String(req.body.reason) }, actorOf(req), requestMeta(req)), 'messages.credit_and_reissue');

export const getInvoice = async (req: Request, res: Response) => successResponse(res, await invoiceService.getInvoice(req.params.id as string, actorOf(req), scopeOf(req)));

export const createInvoice = async (req: Request, res: Response) => createdResponse(res, await invoiceService.createManual(req.body, actorOf(req)), 'messages.invoice_created');

/** 200 with the existing invoice, 201 with a new draft. */
/** Owner 2026-10-24 (MVP v1.38 §12 rule 35): the consultation as one of the visit's services. */
export const visitConsultation = async (req: Request, res: Response) =>
  successResponse(res, await invoiceService.visitConsultation(req.params.encounterId as string, actorOf(req), scopeOf(req)));

/** 052 (MVP v1.50 §12 rule 35, *Collected by*): the visit's services and the invoices that bill them. */
export const visitBilling = async (req: Request, res: Response) =>
  successResponse(res, await returnService.visitBillingWithReturns(req.params.encounterId as string, actorOf(req), scopeOf(req)));

/** Invoices Send (§20 (a)): the doctor's own visits; Owner and Admin any. */
const sendScopeOf = (req: Request): invoiceService.SendScope => (resolvedPermission(req)?.scope === 'all' ? 'all' : 'own');

/**
 * 052 (MVP v1.50 §12 rules 38–39): *Send insurance bill* / *Send cash bill* — 201 with a new draft (the visit's first or a
 * supplementary one), 200 with the rebuilt, unchanged or withdrawn one.
 */
export const sendVisitBill = async (req: Request, res: Response) => {
  const result = await invoiceService.sendVisitBill(req.params.encounterId as string, req.body.bill_as as BillAs, actorOf(req), sendScopeOf(req), requestMeta(req));
  if (result.created) return createdResponse(res, result, 'messages.bill_sent');
  return successResponse(res, result, result.cancelled ? 'messages.bill_withdrawn' : result.unchanged ? 'messages.bill_unchanged' : 'messages.bill_sent');
};

export const invoiceForEncounter = async (req: Request, res: Response) => {
  const { invoice, created } = await invoiceService.invoiceForEncounter(req.params.encounterId as string, actorOf(req), requestMeta(req));
  return created ? createdResponse(res, invoice, 'messages.invoice_created') : successResponse(res, invoice);
};

/** 037 (MVP v1.33 §12 rule 28): the appointment's check-in invoice — `{ invoice, created }`, 201 for a new draft, 200 for the live one. */
export const invoiceForAppointment = async (req: Request, res: Response) => {
  const result = await invoiceService.invoiceForAppointment(req.params.appointmentId as string, actorOf(req), requestMeta(req));
  return result.created ? createdResponse(res, result, 'messages.invoice_created') : successResponse(res, result);
};

/** MVP v1.17 §12 rule 27: a person waives a completed visit with no live invoice (Invoices Update). */
export const waiveVisit = async (req: Request, res: Response) =>
  successResponse(res, await invoiceService.waiveVisit(req.params.encounterId as string, req.body.note as string, actorOf(req)), 'messages.visit_no_charge');

export const updateInvoice = async (req: Request, res: Response) =>
  successResponse(res, await invoiceService.updateInvoice(req.params.id as string, req.body, actorOf(req)), 'messages.invoice_saved');

export const refreshInvoice = async (req: Request, res: Response) =>
  successResponse(res, await invoiceService.refreshInvoice(req.params.id as string, actorOf(req), requestMeta(req)), 'messages.invoice_refreshed');

export const issueInvoice = async (req: Request, res: Response) =>
  successResponse(res, await invoiceService.issueInvoice(req.params.id as string, actorOf(req), requestMeta(req)), 'messages.invoice_issued');

export const cancelInvoice = async (req: Request, res: Response) =>
  successResponse(res, await invoiceService.cancelInvoice(req.params.id as string, req.body.reason as string, actorOf(req)), 'messages.invoice_cancelled');

export const addItem = async (req: Request, res: Response) => createdResponse(res, await invoiceService.addItem(req.params.id as string, req.body, actorOf(req)), 'messages.invoice_item_saved');

export const updateItem = async (req: Request, res: Response) =>
  successResponse(res, await invoiceService.updateItem(req.params.id as string, req.body, actorOf(req)), 'messages.invoice_item_saved');

export const deleteItem = async (req: Request, res: Response) =>
  successResponse(res, await invoiceService.deleteItem(req.params.id as string, actorOf(req)), 'messages.invoice_item_deleted');

export const getPatientBalance = async (req: Request, res: Response) =>
  successResponse(res, await invoiceService.patientBalance(req.params.id as string, currentUser(req).organization_id));

export const getPatientOutstanding = async (req: Request, res: Response) =>
  successResponse(res, await invoiceService.patientOutstanding(req.params.id as string, actorOf(req), scopeOf(req)));

export const getPatientCreditNotes = async (req: Request, res: Response) =>
  successResponse(res, await invoiceService.patientCreditNotes(req.params.id as string, actorOf(req), scopeOf(req)));

export const createPlanInvoice = async (req: Request, res: Response) =>
  createdResponse(res, await invoiceService.invoiceForPlan(req.params.id as string, req.body, actorOf(req), requestMeta(req)), 'messages.invoice_created');

export const getPlanInvoices = async (req: Request, res: Response) => successResponse(res, await invoiceService.planInvoices(req.params.id as string, actorOf(req), scopeOf(req)));

export const createCreditNote = async (req: Request, res: Response) =>
  createdResponse(
    res,
    await creditService.createCreditNote(
      req.params.id as string,
      // only what the route validates: the line link and the whole-line flag are the return approval's (spec §12 rule 44), never a client's
      { reason: req.body.reason, procedure_id: req.body.procedure_id, patient_amount: req.body.patient_amount, insurer_amount: req.body.insurer_amount },
      actorOf(req)
    ),
    'messages.credit_note_created'
  );

export const listCreditNotes = async (req: Request, res: Response) => successResponse(res, await creditService.listCreditNotes(req.params.id as string, actorOf(req), scopeOf(req)));

// ---- v1.63.8 (spec §12 rule 44): the return request ----------------------------------------------------------------------------

/** Invoices Request return: `all` = any visit, `own` = the visits the user provides (§20 (a)). */
const returnScopeOf = (req: Request): returnService.RequestScope => (resolvedPermission(req)?.scope === 'own' ? 'own' : 'all');

export const requestReturn = async (req: Request, res: Response) =>
  createdResponse(
    res,
    await returnService.requestReturn(
      req.params.procedureId as string,
      { reason: req.body.reason, kind: req.body.kind, patient_amount: req.body.patient_amount, insurer_amount: req.body.insurer_amount },
      actorOf(req),
      returnScopeOf(req),
      requestMeta(req)
    ),
    'messages.return_requested'
  );

/** `GET /return-requests` (Invoices Update): the queue of the branches the approver works in. */
export const listReturns = async (req: Request, res: Response) => successResponse(res, await returnService.list(queryOf<returnService.ListQuery>(req), actorOf(req), { approve: true }));

/** `GET /return-requests/mine` (Invoices Request return): the requests the user made. */
export const listMyReturns = async (req: Request, res: Response) => successResponse(res, await returnService.list(queryOf<returnService.ListQuery>(req), actorOf(req), { approve: false }));

export const approveReturn = async (req: Request, res: Response) =>
  successResponse(
    res,
    await returnService.approve(req.params.id as string, { patient_amount: req.body.patient_amount, insurer_amount: req.body.insurer_amount, note: req.body.note }, actorOf(req), requestMeta(req)),
    'messages.return_approved'
  );

export const declineReturn = async (req: Request, res: Response) =>
  successResponse(res, await returnService.decline(req.params.id as string, { reason: req.body.reason }, actorOf(req), requestMeta(req)), 'messages.return_declined');

export const withdrawReturn = async (req: Request, res: Response) => successResponse(res, await returnService.withdraw(req.params.id as string, actorOf(req), requestMeta(req)), 'messages.return_withdrawn');

/** The statement fails closed: only a full Invoices Read gets everyone's tables and money; any narrower grant (a doctor's `summary`, a custom role's `own`) gets the narrowed one (v1.63.11). */
const statementScopeOf = (req: Request): invoiceService.Scope => (resolvedPermission(req)?.scope === 'all' ? 'all' : 'summary');

/** `GET /patients/:id/statement` - v1.63.11, MVP §12 rule 45 (Invoices Read; a doctor's `summary` scope gets their own tables only). */
export const getStatement = async (req: Request, res: Response) =>
  successResponse(res, await invoiceService.patientStatement(req.params.id as string, actorOf(req), statementScopeOf(req), queryOf<{ from?: string; to?: string }>(req)));
