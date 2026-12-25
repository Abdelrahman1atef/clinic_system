/**
 * T092 (#600): the confirmation a restore needs before it may be asked for.
 *
 * A restore is the one operation that can take a clinic's records away, so it cannot be one button press. Two things stand between the decision and the
 * request, and both are here rather than in the screen:
 *
 *   - a **preview** the person must have seen. It is computed by the server from the backup index and the clock - the point in time, how old it is, what
 *     the backup covered - and it mints a token bound to that backup, that person and that organisation. A screen that skipped the preview has no token
 *     and cannot start anything;
 *   - a **phrase** typed into the confirmation. `RESTORE` in capitals, because it cannot be produced by a double-click, a sticky Enter key or a
 *     mis-read dialog, and because the phrase is not the safety - the token is - it only has to be deliberate.
 *
 * The token is single use, expires in ten minutes, and is bound to the artifact: a preview of yesterday's backup cannot start a restore of last week's.
 * It lives in this process's memory on purpose. A restart loses pending confirmations, which costs the person one more look at the facts - and a
 * confirmation that survived a restart would be a confirmation nobody re-read.
 */

import crypto from 'crypto';

/** Long enough to read the facts and think, short enough that a stale tab cannot restore anything. */
export const CONFIRMATION_TTL_MS = 10 * 60 * 1000;

/** The word the person types. Uppercase Latin, so a keyboard layout or a case-insensitive comparison cannot turn a stray keystroke into consent. */
export const CONFIRMATION_PHRASE = 'RESTORE';

export interface RestoreConfirmation {
  token: string;
  phrase: string;
  expires_at: string;
}

interface Pending {
  token: string;
  user_id: string;
  organization_id: string;
  artifact: string;
  point_in_time: string;
  expires_at: number;
}

const pending = new Map<string, Pending>();

export interface MintInput {
  user_id: string;
  organization_id: string;
  artifact: string;
  point_in_time: string;
  now: Date;
}

export const mintConfirmation = (input: MintInput): RestoreConfirmation => {
  // Expired entries are dropped as they are met rather than on a timer: this map only ever holds the confirmations of people who are looking at the
  // screen right now, and a timer in a service that also holds the backup schedule is one more thing that can stop.
  for (const [token, entry] of pending) if (entry.expires_at <= input.now.getTime()) pending.delete(token);
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = input.now.getTime() + CONFIRMATION_TTL_MS;
  pending.set(token, {
    token,
    user_id: input.user_id,
    organization_id: input.organization_id,
    artifact: input.artifact,
    point_in_time: input.point_in_time,
    expires_at: expiresAt,
  });
  return { token, phrase: CONFIRMATION_PHRASE, expires_at: new Date(expiresAt).toISOString() };
};

export type ConsumeRefusal = 'unknown-token' | 'expired' | 'wrong-artifact' | 'wrong-user' | 'wrong-organization' | 'wrong-phrase';

export interface ConsumeInput {
  token: string;
  phrase: string;
  user_id: string;
  organization_id: string;
  artifact: string;
  now: Date;
}

/**
 * Take the confirmation, or refuse it with the reason. The token is removed before anything is checked, so a refusal cannot be retried into a success
 * and a token that is presented twice does nothing the second time.
 */
export const consumeConfirmation = (input: ConsumeInput): { ok: true } | { ok: false; reason: ConsumeRefusal } => {
  const entry = pending.get(input.token);
  if (!entry) return { ok: false, reason: 'unknown-token' };
  pending.delete(input.token);
  if (entry.expires_at <= input.now.getTime()) return { ok: false, reason: 'expired' };
  if (entry.user_id !== input.user_id) return { ok: false, reason: 'wrong-user' };
  if (entry.organization_id !== input.organization_id) return { ok: false, reason: 'wrong-organization' };
  if (entry.artifact !== input.artifact) return { ok: false, reason: 'wrong-artifact' };
  if (input.phrase.trim().toUpperCase() !== CONFIRMATION_PHRASE) return { ok: false, reason: 'wrong-phrase' };
  return { ok: true };
};

/** The point in time the confirmation was minted for, so the request carries the facts the person actually agreed to rather than the ones read again. */
export const confirmedPointInTime = (token: string): string | null => {
  const entry = pending.get(token);
  return entry ? entry.point_in_time : null;
};

/** Tests only: a module-level map is state, and a test that inherits another test's confirmations proves nothing. */
export const clearConfirmations = (): void => pending.clear();
