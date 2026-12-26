import { Request, Response } from 'express';
import * as procurementService from './procurement.service';
import { createdResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

/** 079 WP-18 T108/T109: thin handlers. The organisation comes from the authenticated user, never from the body. */
const orgOf = (req: Request) => currentUser(req).organization_id;
const actorOf = (req: Request) => currentUser(req).id;

/**
 * The wire form of money, quantities and dates, converted once here instead of inside the service.
 *
 * The validator hands over digit strings - money and quantities as strings so a JSON number never becomes a float - and ISO
 * dates. The service, the rule functions and Prisma speak BigInt and Date, and Prisma refuses anything else. Recording a quote
 * answered 500 twice for exactly this: first the arithmetic mixed a string product with a BigInt, then `received_on` reached
 * Prisma as a string. Converting at the edge keeps the service's own contract true for every caller - its tests build those
 * inputs with BigInt and Date directly - and keeps one place responsible for what the wire means.
 */
const big = (value: string) => BigInt(value);
const day = (value: string | null | undefined) => (value ? new Date(value) : null);

/** The three writes whose body carries money, quantities or dates; every other route passes its body through untouched. */
type RequestWire = {
  currency: string; needed_by?: string | null; note?: string | null;
  lines: Array<{ description: string; quantity_milli: string; unit: string; catalog_item_id?: string | null; note?: string | null }>;
};
type QuoteWire = {
  book_id: string; supplier_ref: string; supplier_name: string; currency: string; received_on: string; valid_until?: string | null;
  freight_minor?: string; discount_minor?: string; note?: string | null;
  lines: Array<{ request_line_id: string; quantity_milli: string; unit_price_minor: string; unit?: string | null; lead_time_days?: number | null; note?: string | null }>;
};
type RevisionWire = {
  freight_minor?: string; discount_minor?: string; change_note?: string | null;
  lines: Array<{ catalog_item_id?: string | null; description: string; quantity_milli: string; unit: string; unit_price_minor: string }>;
};

export const listRequests = async (req: Request, res: Response) =>
  successResponse(res, await procurementService.list(orgOf(req), req.query.status as string | undefined));

export const getRequest = async (req: Request, res: Response) =>
  successResponse(res, await procurementService.get(req.params.id as string, orgOf(req)));

export const createRequest = async (req: Request, res: Response) => {
  const body = req.body as RequestWire;
  return createdResponse(res, await procurementService.create({
    currency: body.currency,
    needed_by: day(body.needed_by),
    note: body.note ?? null,
    lines: body.lines.map((line) => ({ ...line, quantity_milli: big(line.quantity_milli) })),
  }, orgOf(req), actorOf(req)), 'messages.procurement_request_saved');
};

export const submitRequest = async (req: Request, res: Response) =>
  successResponse(res, await procurementService.submit(req.params.id as string, orgOf(req), actorOf(req)), 'messages.procurement_request_saved');

export const recordQuote = async (req: Request, res: Response) => {
  const body = req.body as QuoteWire;
  return createdResponse(res, await procurementService.recordQuote(req.params.id as string, {
    book_id: body.book_id,
    supplier_ref: body.supplier_ref,
    supplier_name: body.supplier_name,
    currency: body.currency,
    received_on: day(body.received_on) as Date,
    valid_until: day(body.valid_until),
    freight_minor: big(body.freight_minor ?? '0'),
    discount_minor: big(body.discount_minor ?? '0'),
    note: body.note ?? null,
    lines: body.lines.map((line) => ({
      ...line, quantity_milli: big(line.quantity_milli), unit_price_minor: big(line.unit_price_minor),
    })),
  }, orgOf(req), actorOf(req)), 'messages.procurement_quote_saved');
};

export const createOrder = async (req: Request, res: Response) =>
  createdResponse(res, await procurementService.createOrder(req.params.id as string, req.body, orgOf(req), actorOf(req)), 'messages.procurement_order_created');

export const compareQuotes = async (req: Request, res: Response) =>
  successResponse(res, await procurementService.compare(req.params.id as string, orgOf(req)));

export const approveRevision = async (req: Request, res: Response) =>
  successResponse(res, await procurementService.approveRevision(req.params.id as string, req.body, orgOf(req), actorOf(req)), 'messages.procurement_order_approved');

export const commitOrder = async (req: Request, res: Response) =>
  successResponse(res, await procurementService.commit(req.params.id as string, orgOf(req), actorOf(req)), 'messages.procurement_order_committed');

export const startRevision = async (req: Request, res: Response) => {
  const body = req.body as RevisionWire;
  return createdResponse(res, await procurementService.startRevision(req.params.id as string, {
    freight_minor: big(body.freight_minor ?? '0'),
    discount_minor: big(body.discount_minor ?? '0'),
    change_note: body.change_note ?? null,
    lines: body.lines.map((line) => ({
      ...line, quantity_milli: big(line.quantity_milli), unit_price_minor: big(line.unit_price_minor),
    })),
  }, orgOf(req), actorOf(req)), 'messages.procurement_order_revision_saved');
};

export const listOrders = async (req: Request, res: Response) =>
  successResponse(res, await procurementService.listOrders(orgOf(req), req.query.status as string | undefined));

export const getOrder = async (req: Request, res: Response) =>
  successResponse(res, await procurementService.getOrder(req.params.id as string, orgOf(req)));

export const cancelRequest = async (req: Request, res: Response) =>
  successResponse(res, await procurementService.cancel(req.params.id as string, orgOf(req), actorOf(req)), 'messages.procurement_request_cancelled');
