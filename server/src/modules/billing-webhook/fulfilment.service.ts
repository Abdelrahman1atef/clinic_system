import type { Prisma } from '@prisma/client';
import { logger } from '../../config/logger';
import { runAsOrganization } from '../../shared/request-context';
import { STALE_IN_FLIGHT_MS } from '../../shared/stale-window';
import * as repo from './fulfilment.repository';

/**
 * 079 WP-07 T069-01 (COMM-06, COMM-11): one fulfilment, once - and the second call answers with what the first one did.
 *
 * The task's sentence is the whole design: "a retry that resumes a partial failure instead of repeating a payment". Three things follow, and each is a
 * decision here rather than an accident:
 *
 *  - The attempt row is written **before** the work and updated after it, never inside the work's transaction. A row written inside a transaction that
 *    then rolled back would leave nothing to resume from - the crash this record exists for is the one between the row and the grant.
 *  - A key that already succeeded is **not run again**: the stored result is returned, so a redelivered callback under a new event id, or an operator's
 *    retry, cannot charge or grant twice.
 *  - A key that failed, or was left `pending` by a crash, is resumed **on the same row** - and only one caller can take that row, because the reopen is a
 *    conditional update on the state and attempt number it read. The caller that loses re-reads and answers instead of running the work, so `attempt_no`
 *    counts recoveries rather than callers.
 *
 * What this does not do, deliberately: it does not decide *whether* the work is safe to repeat. That is the caller's - `applyGatewayResult` already
 * refuses a second charge on a settled payment, and `gateway_events` already refuses a second delivery of the same callback. This record says what
 * fulfilment did and how far it got; the two questions are different and neither replaces the other.
 */
export type FulfilmentAnswer<T> =
  /** The work ran now, and this is what it did. */
  | { outcome: 'granted'; result: T }
  /** The work had already succeeded: this is what it did then, and nothing ran this time. */
  | { outcome: 'replayed'; result: Prisma.JsonValue | null }
  /**
   * Another caller holds this attempt and is working on it now. Nothing ran here, nothing failed, and the row is not ours to finish - so the answer says
   * so rather than claiming a grant this call did not make.
   */
  | { outcome: 'in_progress' };

const isStale = (attempt: { taken_at: Date | null }): boolean => !attempt.taken_at || Date.now() - attempt.taken_at.getTime() > STALE_IN_FLIGHT_MS;

const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const fulfil = async <T>(
  input: { organization_id: string; idempotency_key: string; kind: string },
  apply: () => Promise<T>
): Promise<FulfilmentAnswer<T>> =>
  /**
   * The attempt rows are tenant-scoped by row-level security, and the callback that calls this is platform-level: `applyGatewayResult` sets the clinic's
   * context for itself, which is the work - after the row is written. Taking the context here, from the organisation the input names, is why no caller has
   * to remember it: a rule that depends on every caller remembering is the rule that breaks once.
   */
  runAsOrganization(input.organization_id, () => fulfilIn(input, apply));

const fulfilIn = async <T>(
  input: { organization_id: string; idempotency_key: string; kind: string },
  apply: () => Promise<T>
): Promise<FulfilmentAnswer<T>> => {
  const run = async (attempt: repo.AttemptRow): Promise<FulfilmentAnswer<T>> => {
    try {
      const result = await apply();
      // A result of `undefined` is not JSON: store an empty object so the row still records that the attempt succeeded.
      await repo.markGranted(attempt.id, (result ?? {}) as Prisma.InputJsonValue);
      return { outcome: 'granted', result };
    } catch (error) {
      await repo.markFailed(attempt.id, describe(error)).catch(() => undefined);
      logger.warn('fulfilment attempt failed', { idempotency_key: input.idempotency_key, kind: input.kind, attempt: attempt.attempt_no });
      throw error;
    }
  };

  let seen = await repo.find(input.organization_id, input.idempotency_key);
  // Each hop is another caller's step landing first; the row only moves forward, so a handful of hops is the whole space.
  for (let hop = 0; hop < 4; hop += 1) {
    if (!seen) {
      let opened: repo.AttemptRow | null = null;
      try {
        opened = await repo.open(input);
      } catch (error) {
        // Two callers with one key at the same instant: the unique index lets exactly one open the attempt. The loser reads the winner's row and answers
        // without running the work - a constraint error escaping here would reach the webhook's catch and answer the provider a 500 for a duplicate
        // callback, which is the one thing this record exists to avoid.
        //
        // The guard is not the error's code: the open can fail for reasons that have nothing to do with a race - a dropped connection, a serialization
        // failure, the tenant policy itself. So the catch asks the question the row can answer: if the attempt exists now, another caller opened it and
        // this call reads the winner's row; if it does not, the failure was real and the error goes to the caller. Nothing else is inferred, and the work
        // runs outside this block, so an error from the work can never be read as a lost race.
        seen = await repo.find(input.organization_id, input.idempotency_key);
        if (!seen) throw error;
        continue;
      }
      return await run(opened);
    }
    if (seen.outcome === 'granted') return { outcome: 'replayed', result: seen.result };
    // A `pending` row taken moments ago is somebody's work in flight, and this call answers rather than taking it - whether it was found on the first
    // look or after losing a race. One taken long enough ago that nobody finished it is a crash, and resuming it is this call's job.
    if (seen.outcome === 'pending' && !isStale(seen)) return { outcome: 'in_progress' };

    const resumed = await repo.reopen(seen);
    if (!resumed) {
      // Another caller moved the row between the read and the reopen: read it again and answer from what it says now.
      seen = await repo.find(input.organization_id, input.idempotency_key);
      if (!seen) throw new Error('fulfilment attempt disappeared while it was being resumed');
      continue;
    }
    return await run(resumed);
  }
  return { outcome: 'in_progress' };
};

/** The attempt as it stands, for a caller that has to report on it rather than run it. */
export const attemptOf = async (organization_id: string, idempotency_key: string): Promise<repo.AttemptRow | null> =>
  repo.find(organization_id, idempotency_key);
