/**
 * 079 WP-18 T108/T109: purchasing requests, quotes and versioned orders.
 *
 * The rules that decide money are in procurement.domain.ts so they can be tested without a database; this file is the order of
 * operations around them. Two things it never does: it never writes a financial entry (accounting owns the bill - T111 is where
 * a purchase becomes a liability), and it never receives stock (T110, blocked on WP-16 T137).
 *
 * Every write here is one transaction opened by `withRequestOrganization`, which is `prisma.$transaction` at the connection's
 * default isolation: **read committed**. Two writers can therefore both read the same order row, so the paths that decide
 * whether a write is allowed lock it first (`lockOrder`, `SELECT … FOR UPDATE`); that lock, not the isolation level, is what
 * makes "the approval is still current" true at the moment of the write. The header and its lines are written in the same
 * transaction, so a failure leaves neither a header without lines nor a moved revision pointer.
 *
 * Each of the six writes records its audit entry inside that same transaction: an entry that survives a rolled-back write, or a
 * write that survives a lost entry, is exactly what an audit trail must not be.
 */
import { AppError, notFound } from '../../shared/errors';
import { withRequestOrganization } from '../../config/db';
import { nextSequenceTx, padSequence } from '../../shared/sequence';
import { recordWithin } from '../audit/audit.service';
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

/** One name for the request's human-readable number; the shared counter, not a count of rows. */
const REQUEST_SEQUENCE = 'procurement_request';

const requireRequest = async (db: repo.Db, id: string, organization_id: string) => {
  const request = await repo.findRequest(db, id, organization_id);
  if (!request) throw notFound('errors.procurement_request_not_found');
  return request;
};

const requireOrder = async (db: repo.Db, id: string, organization_id: string) => {
  const order = await repo.findOrder(db, id, organization_id);
  if (!order) throw notFound('errors.procurement_order_not_found');
  return order;
};

export const list = (organization_id: string, status?: string) => repo.listRequests(repo.db, organization_id, status);

export const get = (id: string, organization_id: string) => requireRequest(repo.db, id, organization_id);

/** The request, its lines, its number and its audit entry land together or not at all. */
export const create = async (
  input: { currency: string; needed_by?: Date | null; note?: string | null; lines: RequestLineInput[] },
  organization_id: string,
  actor_id: string,
) => {
  if (!input.lines.length) {
    throw new AppError(422, 'procurement.request_needs_lines', [{ field: 'lines', key: 'procurement.request_needs_lines' }]);
  }
  return withRequestOrganization(organization_id, async (tx) => {
    const reference = `PR-${padSequence(await nextSequenceTx(tx, organization_id, REQUEST_SEQUENCE))}`;
    const request = await repo.createRequest(tx, {
      organization_id, reference, status: 'draft', currency: input.currency,
      needed_by: input.needed_by ?? null, note: input.note ?? null, requested_by: actor_id,
    });
    await repo.createRequestLines(tx, input.lines.map((line, index) => ({
      organization_id, request_id: request.id, line_number: index + 1,
      catalog_item_id: line.catalog_item_id ?? null, description: line.description,
      quantity_milli: line.quantity_milli, unit: line.unit, note: line.note ?? null,
    })));
    await recordWithin(tx, {
      organization_id, user_id: actor_id, action: 'create', entity_type: 'procurement_request', entity_id: request.id,
      description: `create procurement request ${reference}`,
      changes: { status: { before: null, after: 'draft' }, lines: { before: null, after: input.lines.length } },
    });
    return request;
  });
};

export const submit = async (id: string, organization_id: string, actor_id: string) =>
  withRequestOrganization(organization_id, async (tx) => {
    const request = await requireRequest(tx, id, organization_id);
    if (request.status !== 'draft') {
      throw new AppError(409, 'procurement.request_not_draft', [{ field: 'status', key: 'procurement.request_not_draft' }]);
    }
    await repo.updateRequest(tx, id, organization_id, { status: 'submitted', submitted_at: new Date() });
    await recordWithin(tx, {
      organization_id, user_id: actor_id, action: 'update', entity_type: 'procurement_request', entity_id: id,
      description: `submit procurement request ${request.reference}`,
      changes: { status: { before: 'draft', after: 'submitted' } },
    });
    return { id, status: 'submitted' };
  });

/**
 * Record a supplier's quote. Three refusals before anything is written: a cancelled request takes no quotes, every quoted line
 * must belong to *this* request (not merely to this organisation), and the totals must add up.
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
) =>
  withRequestOrganization(organization_id, async (tx) => {
    const request = await requireRequest(tx, request_id, organization_id);
    if (request.status === 'cancelled') {
      throw new AppError(409, 'procurement.request_cancelled', [{ field: 'request_id', key: 'procurement.request_cancelled' }]);
    }
    if (request.currency !== input.currency) {
      throw new AppError(422, 'procurement.quote_currency_mismatch', [{ field: 'currency', key: 'procurement.quote_currency_mismatch' }]);
    }
    const ownLines = new Set((request.lines ?? []).map((line) => line.id));
    const foreign = input.lines.find((line) => !ownLines.has(line.request_line_id));
    if (foreign) {
      throw new AppError(422, 'procurement.quote_line_other_request', [{ field: 'lines', key: 'procurement.quote_line_other_request' }]);
    }
    const totals = quoteTotals({ lines: input.lines, freight_minor: input.freight_minor, discount_minor: input.discount_minor });
    const quote = await repo.createQuote(tx, {
      organization_id, request_id, book_id: input.book_id, supplier_ref: input.supplier_ref,
      supplier_name: input.supplier_name, currency: input.currency, valid_until: input.valid_until ?? null,
      freight_minor: input.freight_minor, discount_minor: input.discount_minor, status: 'received',
      received_on: input.received_on, note: input.note ?? null, created_by: actor_id,
    });
    await repo.createQuoteLines(tx, input.lines.map((line) => ({
      organization_id, quote_id: quote.id, request_line_id: line.request_line_id,
      quantity_milli: line.quantity_milli, unit_price_minor: line.unit_price_minor,
      lead_time_days: line.lead_time_days ?? null, note: line.note ?? null,
    })));
    await recordWithin(tx, {
      organization_id, user_id: actor_id, action: 'create', entity_type: 'procurement_quote', entity_id: quote.id,
      description: `record quote from ${input.supplier_name} on ${request.reference}`,
      changes: { total_minor: { before: null, after: totals.total_minor.toString() }, lines: { before: null, after: input.lines.length } },
    });
    return quote;
  });

/** Cheapest landed total first. A mixed-currency comparison is refused by rankQuotes rather than converted. */
export const compare = async (request_id: string, organization_id: string) => {
  const request = await requireRequest(repo.db, request_id, organization_id);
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
) =>
  withRequestOrganization(organization_id, async (tx) => {
    // Lock first: the decision is only valid against the revision that is current now, not the one that was current when read.
    await repo.lockOrder(tx, order_id, organization_id);
    const order = await requireOrder(tx, order_id, organization_id);
    const alreadyDecided = (order.approvals ?? []).some((approval) => approval.revision_no === input.revision_no);
    assertRevisionOpenForDecision(order, input.revision_no, alreadyDecided);
    const revision = (order.revisions ?? []).find((row) => row.revision_no === input.revision_no);
    if (!revision) throw notFound('errors.procurement_revision_not_found');
    await repo.recordApproval(tx, {
      organization_id, order_id, revision_id: revision.id, revision_no: input.revision_no,
      decision: input.decision, decided_by: actor_id, note: input.note ?? null,
    });
    const approved = input.decision === 'approved';
    await repo.setOrderState(tx, order_id, organization_id, approved
      ? { status: 'approved', approved_revision_no: input.revision_no }
      : { status: 'draft', approved_revision_no: null });
    await recordWithin(tx, {
      organization_id, user_id: actor_id, action: 'update', entity_type: 'procurement_order', entity_id: order_id,
      description: `${input.decision} revision ${input.revision_no} of purchase order`,
      changes: { approved_revision_no: { before: order.approved_revision_no ?? null, after: approved ? input.revision_no : null } },
    });
    return { id: order_id, status: approved ? 'approved' : 'draft', approved_revision_no: approved ? input.revision_no : null };
  });

/**
 * The external commitment. Refused unless the approver approved the revision that is current (OD-24), and refused twice. It
 * records the commitment and nothing else: no stock moves and no bill is created.
 */
export const commit = async (order_id: string, organization_id: string, actor_id: string) =>
  withRequestOrganization(organization_id, async (tx) => {
    await repo.lockOrder(tx, order_id, organization_id);
    const order = await requireOrder(tx, order_id, organization_id);
    assertCommitAllowed(order);
    await repo.setOrderState(tx, order_id, organization_id, { status: 'committed', committed_at: new Date() });
    await recordWithin(tx, {
      organization_id, user_id: actor_id, action: 'update', entity_type: 'procurement_order', entity_id: order_id,
      description: `commit purchase order to ${order.supplier_name} at revision ${order.current_revision_no}`,
      changes: { status: { before: order.status, after: 'committed' } },
    });
    return { id: order_id, status: 'committed' };
  });

/** Writing a new revision clears the approval: revision N+1 is never approved by revision N's decision. */
export const startRevision = async (
  order_id: string,
  input: {
    lines: { catalog_item_id?: string | null; description: string; quantity_milli: bigint; unit: string; unit_price_minor: bigint }[];
    freight_minor: bigint; discount_minor: bigint; change_note?: string | null;
  },
  organization_id: string,
  actor_id: string,
) =>
  withRequestOrganization(organization_id, async (tx) => {
    await repo.lockOrder(tx, order_id, organization_id);
    const order = await requireOrder(tx, order_id, organization_id);
    if (order.committed_at) {
      throw new AppError(409, 'procurement.order_already_committed', [{ field: 'status', key: 'procurement.order_already_committed' }]);
    }
    const next = nextRevisionState(order);
    const totals = quoteTotals({ lines: input.lines, freight_minor: input.freight_minor, discount_minor: input.discount_minor });
    const revision = await repo.createRevision(tx, {
      organization_id, order_id, revision_no: next.current_revision_no, currency: order.currency,
      subtotal_minor: totals.subtotal_minor, freight_minor: input.freight_minor, discount_minor: input.discount_minor,
      total_minor: totals.total_minor, change_note: input.change_note ?? null, created_by: actor_id,
    });
    await repo.createRevisionLines(tx, input.lines.map((line, index) => ({
      organization_id, revision_id: revision.id, line_number: index + 1,
      catalog_item_id: line.catalog_item_id ?? null, description: line.description, quantity_milli: line.quantity_milli,
      unit: line.unit, unit_price_minor: line.unit_price_minor, line_total_minor: lineTotalMinor(line),
    })));
    await repo.setOrderState(tx, order_id, organization_id, { ...next });
    await recordWithin(tx, {
      // The entry names the revision it created, not the order: an auditor following a revision finds that row itself.
      organization_id, user_id: actor_id, action: 'create', entity_type: 'procurement_order_revision', entity_id: revision.id,
      description: `write revision ${next.current_revision_no} of purchase order ${order_id}`,
      changes: {
        current_revision_no: { before: order.current_revision_no, after: next.current_revision_no },
        approved_revision_no: { before: order.approved_revision_no ?? null, after: null },
      },
    });
    return { id: order_id, ...next };
  });
