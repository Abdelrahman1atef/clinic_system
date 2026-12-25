import type { Prisma } from '@prisma/client';
import { conflict } from '../../shared/errors';
import { recordWithin } from '../audit/audit.service';
import {
  bitsOf,
  compare,
  directionOf,
  preview,
  retryGuard,
  revisionGuard,
  stateOf,
  unexpectedDifferences,
  type AccessState,
  type AppliedSwitch,
  type TallyKey,
  type TransitionPreview,
} from './transition';
import * as repository from './transition.repository';
import { resolve } from './entitlement.service';

/**
 * 079 WP-15 T098-04: the transactional half of the twelve directed transitions (spec §4).
 *
 * This file composes `transition.ts`; it does not restate it. The direction table, which checks a direction declares, what a missing answer means, the
 * revision rule, the retry rule and the comparison are all the pure half's, and the only decisions taken here are the ones that need a database: which
 * direction the clinic is on, what the checks answer against real rows, the lock, and what gets written.
 *
 * The switch is applied by writing the two capability overrides the entitlement resolver already honours - advanced inventory (`core.inventory`) and
 * full accounting (`core.accounting`). That is the existing mechanism for one clinic's modules, so a switch needs no second notion of access and the
 * next request through `resolve` sees the new state. The organisation's book, its history and its stock are never touched: nothing in the tally may
 * move, and if anything does, the switch is refused rather than committed.
 */

const INVENTORY = 'core.inventory';
const ACCOUNTING = 'core.accounting';

/**
 * What a licence switch may move: nothing. Spec §4 is explicit that an existing book is never reset by a licence change, so a direction that changes a
 * quantity, a layer, a balance, a journal, a period or a pending receipt has done something nobody asked it to, and `compare` reports it as unexpected.
 */
const NOTHING_MOVES: readonly TallyKey[] = [];

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

export interface SwitchInput {
  organizationId: string;
  actorId: string;
  /** The state the clinic wants to be in. The direction is derived from where it is now, so a caller cannot name a direction that does not apply. */
  to: AccessState;
  /** The revision the caller's screen showed. A switch applied over someone else's change is refused. */
  expectedRevision: number;
  idempotencyKey: string;
  /** Required by the directions `transition.ts` marks `requiresApproval`. */
  approvedBy?: string;
  reason?: string;
}

export interface SwitchResult {
  replayed: boolean;
  directionId: number;
  revision: number;
  from: AccessState;
  to: AccessState;
  checks: TransitionPreview['checks'];
  differences: ReturnType<typeof compare>;
}

/** Where the clinic is now, read through the same resolution every request uses. */
const currentState = async (organizationId: string): Promise<AccessState> => stateOf(bitsOf(await resolve(organizationId)));

/**
 * What a switch would do, without doing it. The preview takes no lock and writes nothing: it is the screen the clinic reads before deciding, and it must
 * stay safe to call on every keystroke.
 */
export const previewSwitch = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; actorId: string; to: AccessState; approvedBy?: string }
): Promise<TransitionPreview> => {
  const from = await currentState(input.organizationId);
  const direction = directionOf(from, input.to);
  if (!direction) throw conflict('errors.transition_not_available');
  const results = await repository.answerChecks(tx, input.organizationId, direction.checks, {
    actorId: input.actorId,
    approvedBy: input.approvedBy,
  });
  return preview(direction, { results });
};

/**
 * The two overrides that make a state real. They are written inside the caller's transaction, so a switch either lands whole or not at all, and the
 * `ends_at` is far enough out that the override is a standing one rather than a pilot.
 */
const writeBits = async (tx: Prisma.TransactionClient, input: SwitchInput, to: AccessState, now: Date) => {
  const ends = new Date(now.getTime() + 100 * YEAR_MS);
  const reason = input.reason?.trim() || `079 T098-04 access switch to ${to}`;
  for (const [key, enabled] of [
    [INVENTORY, to[0] === '1'],
    [ACCOUNTING, to[1] === '1'],
  ] as const) {
    await tx.tenantFeatureOverride.upsert({
      where: { organization_id_key: { organization_id: input.organizationId, key } },
      create: { organization_id: input.organizationId, key, enabled, reason, ends_at: ends, set_by: input.actorId },
      update: { enabled, reason, ends_at: ends, set_by: input.actorId },
    });
  }
};

/**
 * Apply one direction. Everything the spec's §4 row requires happens here in one transaction: the advisory lock for the duration, the retry check, the
 * revision check, the preview against real rows, the before/after comparison, and the record of what was applied.
 */
export const applySwitch = async (tx: Prisma.TransactionClient, input: SwitchInput): Promise<SwitchResult> => {
  // Keyed on the ORGANISATION, not on the request. Two switches for one clinic are one invariant - the access revision - and a lock per
  // idempotency key lets them run at the same time: both read the same revision, both pass the guard, and the history ends up claiming two
  // switches applied from one state. Keying on the clinic makes the second wait here and then fail the revision check, which is the answer.
  await tx.$queryRaw`WITH held AS MATERIALIZED (SELECT pg_advisory_xact_lock(78201, hashtext(${input.organizationId}))) SELECT true AS locked FROM held`;

  // The retry is decided BEFORE the current state is read, and that order is the whole point: a switch that succeeded has already moved the clinic, so
  // asking `directionOf(current, to)` on the retry would find no direction at all and answer a replay with "that transition does not exist". The shard
  // found exactly that on the first head that ran these cases. The direction a retry is asking for is the one its own recorded row started from.
  const applied = await repository.findApplied(tx, input.organizationId, input.idempotencyKey);
  if (applied) {
    const prior: AppliedSwitch = {
      key: applied.idempotency_key,
      directionId: applied.direction_id,
      revision: applied.revision,
      appliedAt: applied.applied_at.toISOString(),
    };
    const requested = directionOf(applied.from_state as AccessState, input.to);
    // -1 stands for "not one of the twelve": a key reused with a target the original switch could never have had is a conflict, not a replay.
    const retry = retryGuard(input.idempotencyKey, requested?.id ?? -1, prior);
    if (retry.kind === 'replay') {
      return {
        replayed: true,
        directionId: applied.direction_id,
        revision: applied.revision,
        from: applied.from_state as AccessState,
        to: applied.to_state as AccessState,
        checks: [],
        differences: [],
      };
    }
    if (retry.kind === 'conflict') throw conflict('errors.idempotency_conflict');
  }

  // Before the direction is derived: a caller whose screen is out of date is answered "stale", not "that transition does not exist" - the second
  // of two concurrent switches is exactly that caller, and telling it the transition is impossible would be a false answer about its own request.
  const current = await repository.readRevision(tx, input.organizationId);
  const revisionCheck = revisionGuard(current, input.expectedRevision);
  if (!revisionCheck.ok) throw conflict('errors.transition_stale');

  const from = await currentState(input.organizationId);
  const direction = directionOf(from, input.to);
  if (!direction) throw conflict('errors.transition_not_available');

  const results = await repository.answerChecks(tx, input.organizationId, direction.checks, {
    actorId: input.actorId,
    approvedBy: input.approvedBy,
  });
  const decision = preview(direction, { results });
  if (!decision.allowed) throw conflict('errors.transition_refused');

  const before = await repository.tally(tx, input.organizationId);
  await writeBits(tx, input, direction.to, new Date());
  const after = await repository.tally(tx, input.organizationId);

  const differences = compare(before, after, NOTHING_MOVES);
  if (unexpectedDifferences(differences, NOTHING_MOVES).length > 0) throw conflict('errors.transition_moved_stock');

  const revision = current + 1;
  const row = await repository.recordApplied(tx, {
    organizationId: input.organizationId,
    key: input.idempotencyKey,
    directionId: direction.id,
    from: direction.from,
    to: direction.to,
    revision,
    actorId: input.actorId,
    differences,
  });

  await recordWithin(tx, {
    organization_id: input.organizationId,
    user_id: input.actorId,
    action: 'update',
    entity_type: 'organization_access',
    entity_id: row.id,
    description: `access switch ${direction.from} -> ${direction.to}`,
    changes: {
      access_state: { before: direction.from, after: direction.to },
      revision: { before: current, after: revision },
      approved_by: { before: null, after: input.approvedBy ?? null },
    },
  });

  return { replayed: false, directionId: direction.id, revision, from, to: input.to, checks: decision.checks, differences };
};

/** The revision a caller has to send back with its switch. */
export const accessRevision = (tx: Prisma.TransactionClient, organizationId: string): Promise<number> =>
  repository.readRevision(tx, organizationId);
