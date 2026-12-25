import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';

/**
 * 079 WP-18 T108/T109: the purchasing tables. Organisation-scoped throughout, so another clinic's id reads as a 404 rather
 * than as a row. The domain rules live in procurement.domain.ts; this file only reads and writes.
 */
const REQUEST_SELECT = {
  id: true, organization_id: true, reference: true, status: true, currency: true, needed_by: true, note: true,
  requested_by: true, submitted_at: true, awarded_quote_id: true, created_at: true, updated_at: true,
} as const;

export const listRequests = (organization_id: string, status?: string) =>
  prisma.procurementRequest.findMany({
    where: { organization_id, ...(status ? { status } : {}) },
    select: REQUEST_SELECT,
    orderBy: { created_at: 'desc' },
    take: 200,
  });

export const findRequest = (id: string, organization_id: string) =>
  prisma.procurementRequest.findFirst({
    where: { id, organization_id },
    select: { ...REQUEST_SELECT, lines: { orderBy: { line_number: 'asc' } }, quotes: { orderBy: { received_on: 'asc' } } },
  });

export const createRequest = (data: Prisma.ProcurementRequestUncheckedCreateInput) =>
  prisma.procurementRequest.create({ data, select: REQUEST_SELECT });

export const updateRequest = (id: string, organization_id: string, data: Prisma.ProcurementRequestUncheckedUpdateInput) =>
  prisma.procurementRequest.updateMany({ where: { id, organization_id }, data });

export const createRequestLines = (data: Prisma.ProcurementRequestLineCreateManyInput[]) =>
  prisma.procurementRequestLine.createMany({ data });

export const createQuote = (data: Prisma.ProcurementQuoteUncheckedCreateInput) =>
  prisma.procurementQuote.create({ data, select: { id: true, currency: true, supplier_ref: true, supplier_name: true } });

export const createQuoteLines = (data: Prisma.ProcurementQuoteLineCreateManyInput[]) =>
  prisma.procurementQuoteLine.createMany({ data });

export const findQuote = (id: string, organization_id: string) =>
  prisma.procurementQuote.findFirst({
    where: { id, organization_id },
    select: { id: true, request_id: true, currency: true, freight_minor: true, discount_minor: true, lines: true },
  });

export const findOrder = (id: string, organization_id: string) =>
  prisma.procurementOrder.findFirst({
    where: { id, organization_id },
    select: {
      id: true, organization_id: true, status: true, currency: true, current_revision_no: true, approved_revision_no: true,
      committed_at: true, supplier_ref: true, supplier_name: true, book_id: true,
      revisions: { orderBy: { revision_no: 'desc' }, take: 1, select: { id: true, revision_no: true, total_minor: true } },
      approvals: { orderBy: { decided_at: 'desc' }, take: 1, select: { revision_id: true, revision_no: true, decision: true } },
    },
  });

export const createOrder = (data: Prisma.ProcurementOrderUncheckedCreateInput) =>
  prisma.procurementOrder.create({ data, select: { id: true, status: true, current_revision_no: true } });

export const createRevision = (data: Prisma.ProcurementOrderRevisionUncheckedCreateInput) =>
  prisma.procurementOrderRevision.create({ data, select: { id: true, revision_no: true } });

export const createRevisionLines = (data: Prisma.ProcurementOrderRevisionLineCreateManyInput[]) =>
  prisma.procurementOrderRevisionLine.createMany({ data });

export const recordApproval = (data: Prisma.ProcurementOrderApprovalUncheckedCreateInput) =>
  prisma.procurementOrderApproval.create({ data, select: { id: true, revision_no: true, decision: true } });

export const setOrderState = (id: string, organization_id: string, data: Prisma.ProcurementOrderUncheckedUpdateInput) =>
  prisma.procurementOrder.updateMany({ where: { id, organization_id }, data });

export const countRequests = (organization_id: string) => prisma.procurementRequest.count({ where: { organization_id } });
