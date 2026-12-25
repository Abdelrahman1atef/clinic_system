import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';

/**
 * 079 WP-18 T108/T109: the purchasing tables. Organisation-scoped throughout, so another clinic's id reads as a 404 rather
 * than as a row.
 *
 * Every write takes a transaction client. A purchase request is a header and its lines, a quote is a header and its lines, and
 * a revision moves the order's pointer - each of those has to land whole or not at all, so the caller opens the transaction
 * (`withRequestOrganization`) and hands it in here. Reads take the same parameter and are called with `prisma`.
 */
export type Db = Prisma.TransactionClient;

const REQUEST_SELECT = {
  id: true, organization_id: true, reference: true, status: true, currency: true, needed_by: true, note: true,
  requested_by: true, submitted_at: true, awarded_quote_id: true, created_at: true, updated_at: true,
} as const;

export const listRequests = (db: Db, organization_id: string, status?: string) =>
  db.procurementRequest.findMany({
    where: { organization_id, ...(status ? { status } : {}) },
    select: REQUEST_SELECT,
    orderBy: { created_at: 'desc' },
    take: 200,
  });

export const findRequest = (db: Db, id: string, organization_id: string) =>
  db.procurementRequest.findFirst({
    where: { id, organization_id },
    select: {
      ...REQUEST_SELECT,
      lines: { orderBy: { line_number: 'asc' }, select: { id: true, line_number: true, catalog_item_id: true, description: true, quantity_milli: true, unit: true } },
      quotes: {
        orderBy: { received_on: 'asc' },
        select: {
          id: true, book_id: true, supplier_ref: true, supplier_name: true, currency: true,
          freight_minor: true, discount_minor: true, status: true,
          lines: { select: { request_line_id: true, quantity_milli: true, unit: true, unit_price_minor: true } },
        },
      },
    },
  });

export const createRequest = (db: Db, data: Prisma.ProcurementRequestUncheckedCreateInput) =>
  db.procurementRequest.create({ data, select: REQUEST_SELECT });

export const updateRequest = (db: Db, id: string, organization_id: string, data: Prisma.ProcurementRequestUncheckedUpdateInput) =>
  db.procurementRequest.updateMany({ where: { id, organization_id }, data });

export const createRequestLines = (db: Db, data: Prisma.ProcurementRequestLineCreateManyInput[]) =>
  db.procurementRequestLine.createMany({ data });

export const createQuote = (db: Db, data: Prisma.ProcurementQuoteUncheckedCreateInput) =>
  db.procurementQuote.create({ data, select: { id: true, currency: true, supplier_ref: true, supplier_name: true, request_id: true } });

export const createQuoteLines = (db: Db, data: Prisma.ProcurementQuoteLineCreateManyInput[]) =>
  db.procurementQuoteLine.createMany({ data });

export const findQuote = (db: Db, id: string, organization_id: string) =>
  db.procurementQuote.findFirst({
    where: { id, organization_id },
    select: { id: true, request_id: true, currency: true, freight_minor: true, discount_minor: true, lines: true },
  });

export const findOrder = (db: Db, id: string, organization_id: string) =>
  db.procurementOrder.findFirst({
    where: { id, organization_id },
    select: {
      id: true, organization_id: true, status: true, currency: true, current_revision_no: true, approved_revision_no: true,
      committed_at: true, supplier_ref: true, supplier_name: true, book_id: true,
      revisions: { orderBy: { revision_no: 'desc' }, take: 1, select: { id: true, revision_no: true, total_minor: true } },
      approvals: { orderBy: { decided_at: 'desc' }, take: 1, select: { revision_id: true, revision_no: true, decision: true } },
    },
  });

/** The same lock on the request, so two awards of the same request cannot both write an order. */
export const lockRequest = (db: Db, id: string, organization_id: string) =>
  db.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "procurement_requests"
    WHERE "id" = ${id}::uuid AND "organization_id" = ${organization_id}::uuid
    FOR UPDATE`;

/** Locks the order row for the rest of the transaction, so two approvals or a commit and an edit cannot interleave. */
export const lockOrder = (db: Db, id: string, organization_id: string) =>
  db.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "procurement_orders"
    WHERE "id" = ${id}::uuid AND "organization_id" = ${organization_id}::uuid
    FOR UPDATE`;

export const createOrder = (db: Db, data: Prisma.ProcurementOrderUncheckedCreateInput) =>
  db.procurementOrder.create({ data, select: { id: true, status: true, current_revision_no: true } });

export const createRevision = (db: Db, data: Prisma.ProcurementOrderRevisionUncheckedCreateInput) =>
  db.procurementOrderRevision.create({ data, select: { id: true, revision_no: true } });

export const createRevisionLines = (db: Db, data: Prisma.ProcurementOrderRevisionLineCreateManyInput[]) =>
  db.procurementOrderRevisionLine.createMany({ data });

export const recordApproval = (db: Db, data: Prisma.ProcurementOrderApprovalUncheckedCreateInput) =>
  db.procurementOrderApproval.create({ data, select: { id: true, revision_no: true, decision: true } });

export const setOrderState = (db: Db, id: string, organization_id: string, data: Prisma.ProcurementOrderUncheckedUpdateInput) =>
  db.procurementOrder.updateMany({ where: { id, organization_id }, data });

/** The default client, for the read paths that do not open a transaction. */
export const db = prisma;
