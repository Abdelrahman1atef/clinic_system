/**
 * 079 WP-18 T108/T109: purchasing requests, quotes and versioned orders.
 *
 * The rules that decide money are in procurement.domain.ts so they can be tested without a database; this file is the order
 * of operations around them. Two things it never does: it never writes a financial entry (accounting owns the bill - T111 is
 * where a purchase becomes a liability), and it never receives stock (T110, blocked on WP-16 T137).
 */
import { AppError, notFound } from '../../shared/errors';
import * as repo from './procurement.repository';
import {
  assertCommitAllowed, assertRevisionOpenForDecision, lineTotalMinor, nextRevisionState, quoteTotals, rankQuotes,
  type QuoteInput,
} from './procurement.domain';

export type RequestLineInput = {
  catalog_item_id?: string | null;
  description: string;
  quantity_milli: bigint;
  unit: string;
  note?: string | null;
};

const requireRequest = async (id: string, organization_id: string) => {
  const request = await repo.findRequest(id, organization_id);
  if (!request) throw notFound('errors.procurement_request_not_found');
  return request;
};

const requireOrder = async (id: string, organization_id: string) => {
  const order = await repo.findOrder(id, organization_id);
  if (!order) throw notFound('errors.procurement_order_not_found');
  return order;
};

export const list = (organization_id: string, status?: string) => repo.listRequests(organization_id, status);

export const get = (id: string, organization_id: string) => requireRequest(id, organization_id);

export const create = async (
  input: { currency: string; needed_by?: Date | null; note?: string | null; lines: RequestLineInput[] },
  organization_id: string,
  actor_id: string,
) => {
  if (!input.lines.length) {
    throw new AppError(422, 'procurement.request_needs_lines', [{ field: 'lines', key: 'procurement.request_needs_lines' }]);
  }
  const reference = `PR-${String((await repo.countRequests(organization_id)) + 1).padStart(5, '0')}`;
  const request = await repo.createRequest({
    organization_id, reference, status: 'draft', currency: input.currency,
    needed_by: input.needed_by ?? null, note: input.note ?? null, requested_by: actor_id,
  });
  await repo.createRequestLines(input.lines.map((line, index) => ({
    organization_id, request_id: request.id, line_number: index + 1,
    catalog_item_id: line.catalog_item_id ?? null, description: line.description,
    quantity_milli: line.quantity_milli, unit: line.unit, note: line.note ?? null,
  })));
  return request;
};

export const submit = async (id: string, organization_id: string) => {
  const request = await requireRequest(id, organization_id);
  if (request.status !== 'draft') {
    throw new AppError(409, 'procurement.request_not_draft', [{ field: 'status', key: 'procurement.request_not_draft' }]);
  }
  await repo.updateRequest(id, organization_id, { status: 'submitted', submitted_at: new Date() });
  return { id, status: 'submitted' };
};

/**
 * Record a supplier's quote. The book is mandatory and the supplier must exist inside it; the database enforces that pair
 * through the composite foreign key, and the totals are computed here first so a quote that does not add up is never written.
 */
export const recordQuote = async (
  request_id: string,
  input: {
    book_id: string; supplier_ref: string; supplier_name: string; currency: string; valid_until?: Date | null;
    freight_minor: bigint; discount_minor: bigint; received_on: Date; note?: string | null;
    lines: { request_line_id: string; quantity_milli: bigint; unit_price_minor: bigint; lead_time_days?: number | null; note?: string | null }[];
  },
  organization_id: string,
  actor_id: string,
) => {
  const request = await requireRequest(request_id, organization_id);
  if (request.currency !== input.currency) {
    throw new AppError(422, 'procurement.quote_currency_mismatch', [{ field: 'currency', key: 'procurement.quote_currency_mismatch' }]);
  }
  quoteTotals({ lines: input.lines, freight_minor: input.freight_minor, discount_minor: input.discount_minor });
  const quote = await repo.createQuote({
    organization_id, request_id, book_id: input.book_id, supplier_ref: input.supplier_ref,
    supplier_name: input.supplier_name, currency: input.currency, valid_until: input.valid_until ?? null,
    freight_minor: input.freight_minor, discount_minor: input.discount_minor, status: 'received',
    received_on: input.received_on, note: input.note ?? null, created_by: actor_id,
  });
  await repo.createQuoteLines(input.lines.map((line) => ({
    organization_id, quote_id: quote.id, request_line_id: line.request_line_id,
    quantity_milli: line.quantity_milli, unit_price_minor: line.unit_price_minor,
    lead_time_days: line.lead_time_days ?? null, note: line.note ?? null,
  })));
  return quote;
};

/** Cheapest landed total first. A mixed-currency comparison is refused by rankQuotes rather than converted. */
export const compare = async (request_id: string, organization_id: string) => {
  const request = await requireRequest(request_id, organization_id);
  const quotes = (request.quotes ?? []) as unknown as (QuoteInput & { id: string; supplier_name: string })[];
  return rankQuotes(quotes.map((quote) => ({
    id: quote.id, supplier_name: quote.supplier_name, currency: quote.currency,
    freight_minor: BigInt(quote.freight_minor), discount_minor: BigInt(quote.discount_minor),
    lines: quote.lines.map((line) => ({ quantity_milli: BigInt(line.quantity_milli), unit_price_minor: BigInt(line.unit_price_minor) })),
  })));
};

export const approveRevision = async (
  order_id: string,
  input: { revision_no: number; decision: 'approved' | 'rejected'; note?: string | null },
  organization_id: string,
  actor_id: string,
) => {
  const order = await requireOrder(order_id, organization_id);
  const alreadyDecided = (order.approvals ?? []).some((approval) => approval.revision_no === input.revision_no);
  assertRevisionOpenForDecision(order, input.revision_no, alreadyDecided);
  const revision = (order.revisions ?? []).find((row) => row.revision_no === input.revision_no);
  if (!revision) throw notFound('errors.procurement_revision_not_found');
  await repo.recordApproval({
    organization_id, order_id, revision_id: revision.id, revision_no: input.revision_no,
    decision: input.decision, decided_by: actor_id, note: input.note ?? null,
  });
  // Only an approval makes a revision current; a rejection leaves the order unapproved, so it cannot be committed.
  const approved = input.decision === 'approved';
  await repo.setOrderState(order_id, organization_id, approved
    ? { status: 'approved', approved_revision_no: input.revision_no }
    : { status: 'draft', approved_revision_no: null });
  return { id: order_id, status: approved ? 'approved' : 'draft', approved_revision_no: approved ? input.revision_no : null };
};

/**
 * The external commitment. Refused unless the approver approved the revision that is current (OD-24), and refused twice.
 * It records the commitment and nothing else: no stock moves and no bill is created.
 */
export const commit = async (order_id: string, organization_id: string) => {
  const order = await requireOrder(order_id, organization_id);
  assertCommitAllowed(order);
  await repo.setOrderState(order_id, organization_id, { status: 'committed', committed_at: new Date() });
  return { id: order_id, status: 'committed' };
};

/** Writing a new revision clears the approval: revision N+1 is never approved by revision N's decision. */
export const startRevision = async (
  order_id: string,
  input: {
    lines: { catalog_item_id?: string | null; description: string; quantity_milli: bigint; unit: string; unit_price_minor: bigint }[];
    freight_minor: bigint; discount_minor: bigint; change_note?: string | null;
  },
  organization_id: string,
  actor_id: string,
) => {
  const order = await requireOrder(order_id, organization_id);
  if (order.committed_at) {
    throw new AppError(409, 'procurement.order_already_committed', [{ field: 'status', key: 'procurement.order_already_committed' }]);
  }
  const next = nextRevisionState(order);
  const totals = quoteTotals({ lines: input.lines, freight_minor: input.freight_minor, discount_minor: input.discount_minor });
  const revision = await repo.createRevision({
    organization_id, order_id, revision_no: next.current_revision_no, currency: order.currency,
    subtotal_minor: totals.subtotal_minor, freight_minor: input.freight_minor, discount_minor: input.discount_minor,
    total_minor: totals.total_minor, change_note: input.change_note ?? null, created_by: actor_id,
  });
  await repo.createRevisionLines(input.lines.map((line, index) => ({
    organization_id, revision_id: revision.id, line_number: index + 1,
    catalog_item_id: line.catalog_item_id ?? null, description: line.description, quantity_milli: line.quantity_milli,
    unit: line.unit, unit_price_minor: line.unit_price_minor, line_total_minor: lineTotalMinor(line),
  })));
  await repo.setOrderState(order_id, organization_id, { ...next });
  return { id: order_id, ...next };
};
