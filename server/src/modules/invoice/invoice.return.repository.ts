import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

/**
 * v1.63.8 (MVP §12 rule 44): the data side of a billed service's lock and of the return request. Every function takes the organisation (row-level security bounds the rest).
 */
export type Tx = Prisma.TransactionClient;

const NAME = { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } } as const;

const REQUEST_INCLUDE = {
  invoice: { select: { id: true, invoice_number: true, branch_id: true, patient_id: true, status: true, patient: { select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } } } },
  invoice_item: { select: { id: true, description: true, procedure_id: true, planned_procedure_id: true } },
  procedure: { select: { id: true, name: true, status: true, tooth_number: true, encounter_id: true, planned_procedure_id: true, encounter: { select: { provider_id: true, branch_id: true } } } },
  requester: NAME,
  decider: NAME,
  credit_note: { select: { id: true, credit_number: true } },
  care_financial_request: { select: { id: true, status: true, payload: true, expires_at: true } },
} as const;

export type RequestRow = Prisma.ProcedureReturnRequestGetPayload<{ include: typeof REQUEST_INCLUDE }>;

// ---- the procedure and its lines -----------------------------------------------------------------------------------------

/** A procedure of the organisation, with the visit's provider and branch (the scope of a request and the branch check). */
export const findProcedure = (id: string, organization_id: string, tx?: Tx) =>
  (tx ?? prisma).procedure.findFirst({
    where: { id, encounter: { branch: { organization_id } } },
    select: { id: true, name: true, status: true, encounter_id: true, planned_procedure_id: true, tooth_number: true, encounter: { select: { id: true, provider_id: true, branch_id: true, patient_id: true } } },
  });

export interface LockedLine {
  invoice_id: string;
  invoice_number: string | null;
  invoice_status: string;
  /** The invoice is fully credited (`credit_patient + credit_insurer` at or above a positive `total`) - nothing on it is billed any more. */
  invoice_fully_credited: boolean;
  item_id: string;
  procedure_id?: string | null;
}

/**
 * Locks, in id order, every live invoice that holds a line of this procedure - its own line (`procedure_id`) or the plan-invoice line of the planned item it performed - and
 * returns those lines. The lock is the one `issue` takes, so a procedure save and an issue are never concurrent (spec §12 rule 44 (e)).
 */
export const lockLinesOfProcedure = (tx: Tx, organization_id: string, procedure: { id: string; planned_procedure_id: string | null }, includeCancelled = false) =>
  tx.$queryRaw<LockedLine[]>`
    SELECT i."id" AS "invoice_id", i."invoice_number", i."status"::text AS "invoice_status",
           (i."total" > 0 AND i."credit_patient" + i."credit_insurer" >= i."total") AS "invoice_fully_credited",
           ii."id" AS "item_id", ii."procedure_id"
    FROM "invoices" i
    JOIN "invoice_items" ii ON ii."invoice_id" = i."id"
    WHERE i."organization_id" = ${organization_id}::uuid AND (${includeCancelled} OR i."status" <> 'cancelled')
      AND (ii."procedure_id" = ${procedure.id}::uuid OR (${procedure.planned_procedure_id}::uuid IS NOT NULL AND ii."planned_procedure_id" = ${procedure.planned_procedure_id}::uuid))
    ORDER BY i."id", ii."id"
    FOR UPDATE OF i`;

/** The same lines without the lock - a read (the visit's service rows). */
export const findLinesOfProcedure = (tx: Tx, organization_id: string, procedure: { id: string; planned_procedure_id: string | null }) =>
  tx.$queryRaw<LockedLine[]>`
    SELECT i."id" AS "invoice_id", i."invoice_number", i."status"::text AS "invoice_status",
           (i."total" > 0 AND i."credit_patient" + i."credit_insurer" >= i."total") AS "invoice_fully_credited", ii."id" AS "item_id"
    FROM "invoices" i
    JOIN "invoice_items" ii ON ii."invoice_id" = i."id"
    WHERE i."organization_id" = ${organization_id}::uuid AND i."status" <> 'cancelled'
      AND (ii."procedure_id" = ${procedure.id}::uuid OR (${procedure.planned_procedure_id}::uuid IS NOT NULL AND ii."planned_procedure_id" = ${procedure.planned_procedure_id}::uuid))
    ORDER BY i."id", ii."id"`;

/** The procedures of a visit (id and planned link), for the billed state of its service rows. */
export const findProceduresOfEncounter = (encounter_id: string, organization_id: string) =>
  prisma.procedure.findMany({ where: { encounter_id, encounter: { branch: { organization_id } } }, select: { id: true, planned_procedure_id: true } });

// ---- requests ------------------------------------------------------------------------------------------------------------

export const createRequest = (tx: Tx, data: Prisma.ProcedureReturnRequestUncheckedCreateInput) => tx.procedureReturnRequest.create({ data, include: REQUEST_INCLUDE });

export const expireRequests = async (organization_id: string, tx: Tx = prisma) => {
  const now = new Date();
  const result = await tx.procedureReturnRequest.updateMany({ where: { organization_id, status: 'requested', expires_at: { lte: now } }, data: { status: 'expired' } });
  const linked = await tx.procedureReturnRequest.findMany({
    where: { organization_id, status: 'expired', expires_at: { lte: now }, care_financial_request_id: { not: null } },
    select: { care_financial_request_id: true },
  });
  const ids = linked.flatMap((row) => row.care_financial_request_id ? [row.care_financial_request_id] : []);
  if (ids.length) await tx.careFinancialRequest.updateMany({ where: { organization_id, id: { in: ids }, status: 'pending' }, data: { status: 'expired' } });
  return result;
};

export const findRequest = (id: string, organization_id: string, tx?: Tx) =>
  (tx ?? prisma).procedureReturnRequest.findFirst({ where: { id, organization_id }, include: REQUEST_INCLUDE });

/** Locks one request row (a decision and a withdrawal never run together). */
export const lockRequest = (tx: Tx, id: string, organization_id: string) =>
  tx.$queryRaw<{ id: string; status: string }[]>`SELECT "id", "status"::text AS "status" FROM "procedure_return_requests" WHERE "id" = ${id}::uuid AND "organization_id" = ${organization_id}::uuid FOR UPDATE`;

export const findOpenOfProcedure = (tx: Tx, procedure_id: string) => tx.procedureReturnRequest.findFirst({ where: { procedure_id, status: 'requested' }, select: { id: true } });

export interface RequestFilters {
  organization_id: string;
  status?: 'requested' | 'approved' | 'declined' | 'withdrawn' | 'expired' | 'invalidated';
  procedure_id?: string;
  procedure_ids?: string[];
  requested_by?: string;
  branch_ids?: string[];
  skip: number;
  take: number;
}

const requestWhere = (f: RequestFilters): Prisma.ProcedureReturnRequestWhereInput => ({
  organization_id: f.organization_id,
  ...(f.status ? { status: f.status } : {}),
  ...(f.procedure_id ? { procedure_id: f.procedure_id } : {}),
  ...(f.procedure_ids ? { procedure_id: { in: f.procedure_ids } } : {}),
  ...(f.requested_by ? { requested_by: f.requested_by } : {}),
  ...(f.branch_ids ? { invoice: { branch_id: { in: f.branch_ids } } } : {}),
});

export const findRequests = (f: RequestFilters, tx: Tx = prisma, order: 'asc' | 'desc' = 'desc') =>
  tx.procedureReturnRequest.findMany({
    where: requestWhere(f),
    include: REQUEST_INCLUDE,
    orderBy: [{ created_at: order }, { id: order }],
    skip: f.skip,
    take: f.take,
  });

/** 065: apply the same branch scope to the page and its total, using one read snapshot. */
export const findRequestsWithTotal = (f: RequestFilters) =>
  prisma.$transaction(async (tx) => {
    const items = await findRequests(f, tx, f.status === 'requested' ? 'asc' : 'desc');
    return { items, total: await tx.procedureReturnRequest.count({ where: requestWhere(f) }) };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

export const decideRequest = async (tx: Tx, id: string, data: Prisma.ProcedureReturnRequestUncheckedUpdateManyInput) =>
  (await tx.procedureReturnRequest.updateMany({ where: { id, status: 'requested' }, data })).count === 1;

/**
 * A credit note that leaves a line with nothing to credit closes the open request on that procedure as approved by that note (spec §12 rule 44 (b)); returns how many it closed.
 */
export const closeOpenRequestsOfLine = async (tx: Tx, item_id: string, credit_note_id: string, decided_by: string, except_id?: string) =>
  (
    await tx.procedureReturnRequest.updateMany({
      where: { invoice_item_id: item_id, status: 'requested', ...(except_id ? { id: { not: except_id } } : {}) },
      data: { status: 'approved', credit_note_id, decided_by, decided_at: new Date(), decision_reason: null },
    })
  ).count;

/** The billed lines of these procedures that carry an open request, for the visit's service rows. */
export const findOpenRequestsOfProcedures = (organization_id: string, procedure_ids: string[]) =>
  procedure_ids.length === 0
    ? Promise.resolve([])
    : prisma.procedureReturnRequest.findMany({ where: { organization_id, procedure_id: { in: procedure_ids }, status: 'requested' }, include: REQUEST_INCLUDE });
