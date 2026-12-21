import {
  deleteChallenge as sharedDelete, findChallenge as sharedFind, storeChallenge, updateChallenge as sharedUpdate,
} from '../../shared/challenge';
import { CHALLENGE_TTL_SECONDS, type Challenge, type PlatformSession } from './platform-auth.constants';
import { platformSessionStore } from './session-store';

/**
 * 027 (research R5): the platform realm's state — sessions, idle and step-up markers, attempt counters, challenges and invitations. This module never touches
 * Prisma (administrators are read through `platform-admin`).
 *
 * 079 (#267): **everything except the challenges now goes through `platformSessionStore()`**, the seam the clinic realm already has. The hosted profile keeps
 * Redis unchanged (`session-store.redis.ts` is the code that used to live here, moved); the local profile keeps the same state in the database the clinic
 * already has, in the same table and under the same role as its own sessions. The challenges went with that seam in #360: they live in `shared/challenge.ts`,
 * which the clinic sign-in shares, and `CHALLENGE_STORE=postgres` puts them in the database on the same profile - so nothing here is left on a Redis a clinic's
 * machine does not have (#313).
 */

// ---- challenges (between the password and the code) --------------------------------------------------------------
// 028: the store itself lives in `shared/challenge.ts` (the clinic sign-in uses it too); the platform keeps its
// namespace, so a Redis key keeps its name where there is a Redis, and the local profile keeps the same row in the database.

const NAMESPACE = 'platform';

export const saveChallenge = (token: string, challenge: Challenge) => storeChallenge(NAMESPACE, token, challenge, CHALLENGE_TTL_SECONDS);

export const findChallenge = (token: string): Promise<Challenge | null> => sharedFind<Challenge>(NAMESPACE, token);

/** Keeps the remaining lifetime when the challenge is updated (e.g. the generated secret is stored on it). */
export const updateChallenge = (token: string, challenge: Challenge): Promise<void> => sharedUpdate(NAMESPACE, token, challenge);

export const deleteChallenge = (token: string) => sharedDelete(NAMESPACE, token);

// ---- sessions, idle, step-up, attempts and invitations: the store decides where they live ---------------------------

/**
 * Every function below is a named operation on the seam rather than a Redis call, and that is deliberate: three of them are only correct when they are atomic
 * (consuming a session, reserving an attempt, locking the account), and a primitive interface would let a caller re-assemble them unsafely. The names are the
 * ones the service already used, so nothing above this line had to change.
 */
const store = () => platformSessionStore();

/** `armIdle` is false for a refresh rotation: the console refreshes on its own every few minutes, and re-arming the idle marker there kept an unattended
 * session alive for the whole refresh lifetime (audit A11a-1). Only a sign-in and a real request count as activity. */
export const saveSession = (refreshToken: string, session: PlatformSession, armIdle = true) => store().saveSession(refreshToken, session, armIdle);

/** Atomically reads and deletes the session of this refresh token (rotation): a second caller gets null. */
export const consumeSession = (refreshToken: string): Promise<PlatformSession | null> => store().consumeSession(refreshToken);

export const peekSession = (refreshToken: string): Promise<PlatformSession | null> => store().peekSession(refreshToken);

export const endSession = (sid: string): Promise<void> => store().endSession(sid);

/** Revokes every refresh token of an administrator, optionally keeping one session (`exceptSid`). Returns how many. */
export const revokeAdminSessions = (adminId: string, exceptSid?: string): Promise<number> => store().revokeAdminSessions(adminId, exceptSid);

/** Every access token issued before now is refused on its next use (deactivation, factor reset). */
export const markRevokedBefore = (adminId: string): Promise<void> => store().markRevokedBefore(adminId);

export const revokedBefore = (adminId: string): Promise<number | null> => store().revokedBefore(adminId);

/** Touches the idle marker; false when it had already expired (the session is idle). */
export const touchIdle = (sid: string): Promise<boolean> => store().touchIdle(sid);

export const hasIdle = (sid: string): Promise<boolean> => store().hasIdle(sid);

export const setIdle = (sid: string): Promise<void> => store().setIdle(sid);

export const grantStepUp = (sid: string): Promise<void> => store().grantStepUp(sid);

export const hasStepUp = (sid: string): Promise<boolean> => store().hasStepUp(sid);

/** Counts a failure; at `max` the account locks for 15 minutes, doubling per further lock up to 24 hours. */
export const recordFailure = (adminId: string, max: number): Promise<{ failures: number; lockedForSeconds: number }> => store().recordFailure(adminId, max);

/**
 * C2-06: counts a password attempt BEFORE the password is compared (check-then-act let any number of parallel guesses pass the lock check before the first
 * failure was written). Only the first `max` attempts of a window reach the comparison; one past it locks the account and is refused.
 */
export const reserveAttempt = (adminId: string, max: number): Promise<{ attempt: number; lockedForSeconds: number }> => store().reserveAttempt(adminId, max);

/** A reserved attempt whose password was right is given back (a correct password is not a failure). */
export const releaseAttempt = (adminId: string): Promise<void> => store().releaseAttempt(adminId);

/** A reserved attempt whose password was wrong stays counted; the attempt that reaches `max` locks the account. */
export const settleFailure = (adminId: string, attempt: number, max: number): Promise<number> => store().settleFailure(adminId, attempt, max);

export const lockRemainingSeconds = (adminId: string): Promise<number> => store().lockRemainingSeconds(adminId);

/** A successful full sign-in clears the counter and the lock escalation. */
export const clearFailures = (adminId: string): Promise<void> => store().clearFailures(adminId);

// ---- invitations ----------------------------------------------------------------------------------------------------

export const saveInvite = (token: string, adminId: string): Promise<void> => store().saveInvite(token, adminId);

/** Single use: read and delete in one step. */
export const consumeInvite = (token: string): Promise<string | null> => store().consumeInvite(token);
