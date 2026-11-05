import { clientIp, userAgent } from '../../shared/request-meta';
import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as invoiceService from './invoice.service';
import * as creditService from './invoice.credit';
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
  successResponse(res, await invoiceService.visitBilling(req.params.encounterId as string, actorOf(req), scopeOf(req)));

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
  createdResponse(res, await creditService.createCreditNote(req.params.id as string, req.body, actorOf(req)), 'messages.credit_note_created');

export const listCreditNotes = async (req: Request, res: Response) => successResponse(res, await creditService.listCreditNotes(req.params.id as string, actorOf(req), scopeOf(req)));
