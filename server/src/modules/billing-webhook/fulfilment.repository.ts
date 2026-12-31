import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';

/**
 * 079 WP-07 T069-01 (COMM-06, COMM-11): the fulfilment attempt rows through the application client.
 *
 * Every function takes the organisation and must run in its context (a request, or `runAsOrganization` in the callback path), so the row-level policies
 * keep each clinic to itself - the same rule the subscription repository follows.
 */
export interface AttemptRow {
  id: string;
  organization_id: string;
  idempotency_key: string;
  kind: string;
  outcome: 'pending' | 'granted' | 'failed';
  attempt_no: number;
  taken_at: Date | null;
  result: Prisma.JsonValue | null;
  error: string | null;
}

const SELECT = { id: true, organization_id: true, idempotency_key: true, kind: true, outcome: true, attempt_no: true, taken_at: true, result: true, error: true } as const;

export const find = async (organization_id: string, idempotency_key: string): Promise<AttemptRow | null> =>
  prisma.fulfilmentAttempt.findUnique({ where: { organization_id_idempotency_key: { organization_id, idempotency_key } }, select: SELECT });

/** The first attempt: `pending`, so a crash between this row and the grant leaves a row a retry can find. */
export const open = async (input: { organization_id: string; idempotency_key: string; kind: string }): Promise<AttemptRow> =>
  prisma.fulfilmentAttempt.create({ data: { ...input, outcome: 'pending', taken_at: new Date() }, select: SELECT });

/**
 * A retry of a row that failed or was left pending: the attempt number moves, the key does not.
 *
 * Conditional on the row still being exactly what the caller read, so two callers resuming the same failed row cannot both take it - one wins the update
 * and runs the work, the other gets `null` and answers instead. Without the condition `attempt_no` would count callers rather than recoveries.
 */
export const reopen = async (seen: Pick<AttemptRow, 'id' | 'outcome' | 'attempt_no'>): Promise<AttemptRow | null> => {
  const { count } = await prisma.fulfilmentAttempt.updateMany({
    where: { id: seen.id, outcome: seen.outcome, attempt_no: seen.attempt_no },
    data: { outcome: 'pending', error: null, taken_at: new Date(), attempt_no: { increment: 1 } },
  });
  if (count === 0) return null;
  return prisma.fulfilmentAttempt.findUnique({ where: { id: seen.id }, select: SELECT });
};

export const markGranted = async (id: string, result: Prisma.InputJsonValue): Promise<AttemptRow> =>
  prisma.fulfilmentAttempt.update({ where: { id }, data: { outcome: 'granted', result, error: null }, select: SELECT });

export const markFailed = async (id: string, error: string): Promise<AttemptRow> =>
  prisma.fulfilmentAttempt.update({ where: { id }, data: { outcome: 'failed', error: error.slice(0, 500) }, select: SELECT });
