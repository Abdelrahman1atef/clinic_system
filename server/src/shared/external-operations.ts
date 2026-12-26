import type { ExternalOperationKind, ExternalOperationState, Prisma } from '@prisma/client';
import { conflict } from './errors';
import db from '../config/db';

/**
 * 079 WP-21 T041 (G16, OPS-08): durable tracking of every operation the clinic hands to something outside it.
 *
 * The question this answers is not "did we send it" but **"might it have happened"**. A timeout, a late callback or a connection dropped after the
 * request left are all states where a boolean lies: the invoice may have been issued, the message may have been delivered, the card may have been
 * charged. So the machine has an explicit `uncertain` state, transitions are recorded rather than overwritten, and an operation leaves `uncertain`
 * only on evidence - a callback, a query to the provider, or an operator's decision - never on a retry that assumes the first attempt failed.
 *
 * Idempotency is the database's, not the caller's: `(organization_id, kind, idempotency_key)` is unique, so `open` on a key that already exists
 * returns that row instead of creating a second side effect. A caller that retries after a timeout therefore finds the uncertain row it created the
 * first time, which is the whole point.
 */
type Client = Prisma.TransactionClient;
const client = (c?: Client): Client => c ?? (db as unknown as Client);

export interface OpenInput {
  organization_id: string;
  kind: ExternalOperationKind;
  idempotency_key: string;
  provider: string;
  request_digest?: string | null;
}

export interface Operation {
  id: string;
  state: ExternalOperationState;
  attempts: number;
  external_id: string | null;
  last_error: string | null;
}

/** Which transitions are legal. Anything else is refused rather than silently applied: a state machine that accepts every move documents nothing. */
const ALLOWED: Readonly<Record<ExternalOperationState, readonly ExternalOperationState[]>> = {
  pending: ['succeeded', 'failed', 'uncertain', 'abandoned'],
  // An uncertain operation is resolved by evidence, and may only end in a terminal state. It cannot go back to pending: "we do not know" is not
  // undone by trying again, which is the assumption this table exists to refuse.
  uncertain: ['succeeded', 'failed', 'abandoned'],
  succeeded: [],
  failed: [],
  abandoned: [],
};

export class IllegalTransition extends Error {
  constructor(from: ExternalOperationState, to: ExternalOperationState) {
    super(`external operation cannot move from ${from} to ${to}`);
    this.name = 'IllegalTransition';
  }
}

const select = { id: true, state: true, attempts: true, external_id: true, last_error: true } as const;

const record = (operation: { id: string; organization_id: string }, from: ExternalOperationState | null, to: ExternalOperationState, reason: string | null, evidence: string | null, actor_id: string | null, c?: Client) =>
  client(c).externalOperationEvent.create({
    data: { organization_id: operation.organization_id, operation_id: operation.id, from_state: from, to_state: to, reason, evidence, actor_id },
  });

/**
 * Opens the operation for `idempotency_key`, or returns the one already there. `created` tells the caller which happened, so a caller that finds an
 * existing row knows it must not perform the side effect again.
 */
export const open = async (input: OpenInput, c?: Client): Promise<{ operation: Operation; created: boolean }> => {
  const where = { organization_id_kind_idempotency_key: { organization_id: input.organization_id, kind: input.kind, idempotency_key: input.idempotency_key } };
  const existing = await client(c).externalOperation.findUnique({ where, select: { ...select, organization_id: true } });
  if (existing) return { operation: existing, created: false };

  // Check-then-insert is a race, and a timeout is exactly what makes two overlapping calls likely: the first request may still be in flight when the
  // caller retries. So the insert is allowed to lose the race and re-read the winner rather than surface a raw unique violation to the caller.
  // The create and its opening row are one transaction: an operation whose `history()` does not begin at `pending` is the same defect as a state
  // change with no trail, and a failure between two statements is exactly how it happens.
  const insert = async (tx: Client): Promise<Operation> => {
    const row = await client(tx).externalOperation.create({
      data: {
        organization_id: input.organization_id,
        kind: input.kind,
        idempotency_key: input.idempotency_key,
        provider: input.provider,
        request_digest: input.request_digest ?? null,
      },
      select: { ...select, organization_id: true },
    });
    await record(row, null, 'pending', 'opened', null, null, tx);
    return row;
  };

  try {
    const created = c ? await insert(c) : await db.$transaction(insert);
    return { operation: created, created: true };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const winner = await client(c).externalOperation.findUnique({ where, select: { ...select, organization_id: true } });
    if (!winner) throw error;
    return { operation: winner, created: false };
  }
};

/** P2002: the unique key was taken between the read and the write. Anything else is a real failure and is rethrown. */
const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002';

const current = async (id: string, organization_id: string, c?: Client) => {
  const row = await client(c).externalOperation.findFirst({ where: { id, organization_id }, select: { ...select, organization_id: true } });
  if (!row) throw conflict('errors.external_operation_not_found');
  return row;
};

/** Counts the attempt before the request leaves: the number is the number of things that may have happened. */
/** Counts the attempt against this clinic's operation: the update is scoped by `organization_id`, not by the id alone. */
export const attempted = async (id: string, organization_id: string, c?: Client): Promise<Operation> => {
  await current(id, organization_id, c);
  return client(c).externalOperation.update({ where: { id }, data: { attempts: { increment: 1 } }, select });
};

/**
 * The state change and its transition row are one transaction: a state change with no trail is the thing this table exists to prevent, and two
 * statements are only atomic together inside one.
 */
const transition = async (
  id: string,
  organization_id: string,
  to: ExternalOperationState,
  detail: { reason?: string | null; evidence?: string | null; actor_id?: string | null; external_id?: string | null },
  c?: Client
): Promise<Operation> => {
  const run = async (tx: Client): Promise<Operation> => {
    const row = await current(id, organization_id, tx);
    if (!ALLOWED[row.state].includes(to)) throw new IllegalTransition(row.state, to);
    const terminal = to === 'succeeded' || to === 'failed' || to === 'abandoned';
    const updated = await client(tx).externalOperation.update({
      where: { id },
      data: {
        state: to,
        last_error: to === 'failed' || to === 'uncertain' ? (detail.reason ?? null) : row.last_error,
        external_id: detail.external_id ?? row.external_id,
        ...(terminal ? { resolved_at: new Date() } : {}),
      },
      select,
    });
    await record(row, row.state, to, detail.reason ?? null, detail.evidence ?? null, detail.actor_id ?? null, tx);
    return updated;
  };
  return c ? run(c) : db.$transaction(run);
};

export const succeeded = (id: string, organization_id: string, detail: { external_id?: string | null; evidence?: string | null }, c?: Client) =>
  transition(id, organization_id, 'succeeded', detail, c);

export const failed = (id: string, organization_id: string, detail: { reason: string; evidence?: string | null }, c?: Client) =>
  transition(id, organization_id, 'failed', detail, c);

/**
 * The state a timeout or a dropped connection produces: the request may or may not have reached the provider. Callers must mark this rather than
 * `failed`, because `failed` is a claim about the world that nobody can make from a timeout.
 */
export const uncertain = (id: string, organization_id: string, detail: { reason: string }, c?: Client) =>
  transition(id, organization_id, 'uncertain', detail, c);

export const abandoned = (id: string, organization_id: string, detail: { reason: string; actor_id?: string | null }, c?: Client) =>
  transition(id, organization_id, 'abandoned', detail, c);

/** Everything not yet settled in this clinic - the list an operator works through, and what T045's recovery is measured against. */
export const unresolved = async (organization_id: string, c?: Client) =>
  client(c).externalOperation.findMany({
    where: { organization_id, state: { in: ['pending', 'uncertain'] } },
    orderBy: [{ opened_at: 'asc' }],
    select: { id: true, kind: true, provider: true, idempotency_key: true, state: true, attempts: true, last_error: true, opened_at: true },
  });

export const history = (operation_id: string, organization_id: string, c?: Client) =>
  client(c).externalOperationEvent.findMany({
    where: { operation_id, organization_id },
    orderBy: { at: 'asc' },
    select: { from_state: true, to_state: true, reason: true, evidence: true, actor_id: true, at: true },
  });
