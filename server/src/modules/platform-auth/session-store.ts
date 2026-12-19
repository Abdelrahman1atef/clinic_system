import { env } from '../../config/env';
import type { PlatformSession } from './platform-auth.constants';

/**
 * 079 (#267): the seam between the vendor console and wherever the platform realm's state lives.
 *
 * The clinic realm got this seam first (`modules/auth/session-store.ts`): named operations rather than Redis primitives, two implementations, one chosen from
 * `SESSION_STORE` at first use. The platform realm is the second half of the same promise - a clinic install must not need Redis for a realm it does not run,
 * and a hosted deployment keeps exactly what it has.
 *
 * **Named operations, not primitives.** Three of these are only correct when they are atomic - consuming a refresh token, reserving an attempt, and locking
 * the account - and the escalation is the one that cannot be re-assembled by a caller: the level, the lock's duration and the counter reset have to move
 * together or a burst of parallel guesses stacks the level and locks an administrator out for a day. The Redis path did that with two Lua scripts; the
 * database path does it with one transaction and an advisory lock.
 */
export interface PlatformSessionStore {
  /** Which implementation answered - the same `kind` the clinic seam carries, so a health line or a test can say which is live. */
  readonly kind: 'redis' | 'postgres';

  /** Writes the refresh session; `armIdle` is false on a rotation (a browser refreshing is not a person at the desk, SEC-05). */
  saveSession(refreshToken: string, session: PlatformSession, armIdle: boolean): Promise<void>;
  /** Takes the session for this token and deletes it in one step: a second caller gets `null`, which is the rotation's whole guarantee. */
  consumeSession(refreshToken: string): Promise<PlatformSession | null>;
  /** Reads without consuming (logout must not rotate). */
  peekSession(refreshToken: string): Promise<PlatformSession | null>;
  /** Ends the idle and step-up markers of one session. */
  endSession(sid: string): Promise<void>;
  /** Ends every refresh session of this administrator, optionally keeping one; returns how many went. */
  revokeAdminSessions(adminId: string, exceptSid?: string): Promise<number>;

  /** Refuses every access token issued before now. */
  markRevokedBefore(adminId: string): Promise<void>;
  /** The epoch-ms set by `markRevokedBefore`, or `null`. */
  revokedBefore(adminId: string): Promise<number | null>;

  /** Counts a real request as activity; `false` when the marker had already expired - that is the idle answer. */
  touchIdle(sid: string): Promise<boolean>;
  hasIdle(sid: string): Promise<boolean>;
  setIdle(sid: string): Promise<void>;

  grantStepUp(sid: string): Promise<void>;
  hasStepUp(sid: string): Promise<boolean>;

  /** Counts a failure and locks the account at `max`, returning the lock's length in seconds. */
  recordFailure(adminId: string, max: number): Promise<{ failures: number; lockedForSeconds: number }>;
  /** Reserves an attempt before the password is compared, so parallel guesses cannot all pass the check. */
  reserveAttempt(adminId: string, max: number): Promise<{ attempt: number; lockedForSeconds: number }>;
  /** Gives a reserved attempt back (the password was right). */
  releaseAttempt(adminId: string): Promise<void>;
  /** A reserved attempt whose password was wrong: locks the account when it is the one that reached `max`. */
  settleFailure(adminId: string, attempt: number, max: number): Promise<number>;
  lockRemainingSeconds(adminId: string): Promise<number>;
  clearFailures(adminId: string): Promise<void>;

  /** Single use: read and delete in one step. */
  saveInvite(token: string, adminId: string): Promise<void>;
  consumeInvite(token: string): Promise<string | null>;
}

let chosen: PlatformSessionStore | undefined;

/**
 * The implementation for this process. Lazy so that importing this module does not open a connection - the local profile imports it and must never reach for
 * Redis, and the hosted profile must not open a database connection for a realm it keeps in Redis.
 */
export const platformSessionStore = (): PlatformSessionStore => {
  if (chosen) return chosen;
  // Both are required lazily for the same reason: a static import of either pulls its client into the module graph of every file that imports this seam.
  if (env.SESSION_STORE === 'postgres') {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    chosen = (require('./session-store.pg') as { postgresPlatformSessions: () => PlatformSessionStore }).postgresPlatformSessions();
  } else {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    chosen = (require('./session-store.redis') as { redisPlatformSessions: () => PlatformSessionStore }).redisPlatformSessions();
  }
  return chosen;
};

/** A test can point the seam at one implementation without touching the environment. */
export const usePlatformSessionStore = (store: PlatformSessionStore | undefined): void => {
  chosen = store;
};
