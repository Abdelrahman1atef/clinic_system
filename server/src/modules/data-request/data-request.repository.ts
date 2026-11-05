import type { DataRequestAction, DataRequestStatus, DataRequestType, Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { delegateOf, type ModelName } from '../../shared/tenant-tables';

/**
 * 034 (MVP v1.30 §25 L11): the clinic's register of data-subject requests and their history. Runs inside the
 * organisation's context (row-level security); recording a request touches no patient data.
 */
export interface ListFilters {
  status?: DataRequestStatus;
  type?: DataRequestType;
  overdueBefore?: Date;
}

const OPEN: DataRequestStatus[] = ['received', 'in_progress'];

export const list = (organization_id: string, filters: ListFilters) =>
  prisma.dataSubjectRequest.findMany({
    where: {
      organization_id,
      // Overdue = open and past due, within the chosen status (a closed status and "overdue" find nothing).
      AND: [
        filters.status ? { status: filters.status } : {},
        filters.overdueBefore ? { status: { in: OPEN }, due_at: { lt: filters.overdueBefore } } : {},
      ],
      ...(filters.type ? { type: filters.type } : {}),
    },
    orderBy: [{ due_at: 'asc' }, { created_at: 'desc' }],
    take: 500,
  });

/** The clinic's time zone (its calendar day dates a request). */
export const timezoneOf = async (organization_id: string): Promise<string> =>
  (await prisma.organization.findUnique({ where: { id: organization_id }, select: { timezone: true } }))?.timezone ?? 'UTC';

export const find = (organization_id: string, id: string) =>
  prisma.dataSubjectRequest.findFirst({ where: { id, organization_id }, include: { events: { orderBy: { created_at: 'asc' } } } });

export const patientBrief = (organization_id: string, id: string) =>
  prisma.patient.findFirst({ where: { id, organization_id }, select: { id: true, patient_number: true, first_name: true, last_name: true } });

export const patientNames = async (organization_id: string, ids: string[]) =>
  ids.length
    ? prisma.patient.findMany({
        where: { organization_id, id: { in: ids } },
        select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true },
      })
    : [];

interface EventInput {
  action: DataRequestAction;
  from_status?: DataRequestStatus | null;
  to_status?: DataRequestStatus | null;
  reason?: string | null;
  user_id: string;
}

export const create = (data: Prisma.DataSubjectRequestUncheckedCreateInput, event: EventInput) =>
  prisma.$transaction(async (tx) => {
    const row = await tx.dataSubjectRequest.create({ data });
    await tx.dataSubjectRequestEvent.create({ data: { ...event, request_id: row.id, organization_id: row.organization_id } });
    return row;
  });

export const update = (id: string, organization_id: string, data: Prisma.DataSubjectRequestUncheckedUpdateInput, events: EventInput[]) =>
  prisma.$transaction(async (tx) => {
    const row = await tx.dataSubjectRequest.update({ where: { id }, data });
    for (const event of events) await tx.dataSubjectRequestEvent.create({ data: { ...event, request_id: id, organization_id } });
    return row;
  });

// ---- the patient's full record (audit CLN-11) -----------------------------------------------------------------------------------------

type RecordDelegate = { findMany: (args: object) => Promise<Record<string, unknown>[]> };

/** The most rows one table's query may return for a record. Reaching it is an error: a legal record must never be short without saying so. */
export const RECORD_ROW_LIMIT = 100_000;

/**
 * The rows of one table whose `column` is among `ids`, only the given columns; the clinic's row-level security bounds it to the clinic's own rows. A query that returns
 * exactly `limit` rows may have been cut off, so it throws instead of handing back a record that only looks complete (CLN-11 review).
 */
export const patientRecordRows = async (
  model: ModelName,
  column: string,
  ids: readonly string[],
  columns: readonly string[],
  limit: number = RECORD_ROW_LIMIT
): Promise<Record<string, unknown>[]> => {
  const found = (prisma as unknown as Record<string, RecordDelegate | undefined>)[delegateOf(model)];
  if (!found || typeof found.findMany !== 'function') throw new Error(`data-request: no Prisma delegate for ${model}`);
  const select = Object.fromEntries(columns.map((c) => [c, true]));
  const rows = await found.findMany({ where: { [column]: { in: [...ids] } }, select, take: limit });
  if (rows.length >= limit) throw new Error(`data-request: ${model} reached the record's row limit of ${limit} - the record would be incomplete`);
  return rows;
};

/** A patient's number, for the file name of the record. */
export const patientNumberOf = async (organization_id: string, id: string) =>
  (await prisma.patient.findFirst({ where: { id, branch: { organization_id } }, select: { patient_number: true } }))?.patient_number ?? null;
