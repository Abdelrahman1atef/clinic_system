import { env } from '../../config/env';
import type { GraceRecord, RefreshSession } from './auth.constants';

/**
 * 079 (the Postgres-only install): the seam between the sign-in path and wherever sessions actually live.
 *
 * Today the hosted profile keeps sessions in Redis and the local profile keeps them in the database the product already requires, because a clinic's own machine
 * should not need a second service. The two implementations are `session-store.redis.ts` and `session-store.pg.ts`; `sessionStore()` below picks one from
 * configuration at first use. Nothing in `auth.service.ts` or the routes knows which it got.
 *
 * Every method here is one operation that already existed as a Redis call in `auth.repository.ts`, and each one is a **named** operation rather than a primitive
 * (get/set/eval) on purpose: three of them are only correct when they are atomic - consuming a refresh token, consuming a reset token, and counting a failed
 * attempt - and a primitive interface would let a caller re-assemble them unsafely. `consumeRefreshToken` is the one that matters most: the token must be taken
 * and the grace and spent marks written in a single step, or two callers restoring at the same instant can both be handed a session.
 */
export interface SessionStore {
  /** Writes the refresh session. `armIdle` is false on a rotation: a browser refreshing on its own is not a person at the desk (SEC-05). */
  saveRefreshToken(token: string, session: RefreshSession, armIdle: boolean): Promise<void>;
  /**
   * Takes the session for this token, marks it spent, and writes the grace record - all in one step. Returns `null` when the token is unknown, expired, or was
   * already taken by a concurrent caller.
   */
  consumeRefreshToken(token: string): Promise<RefreshSession | null>;
  /** The grace record for a token presented again inside the rotation window, or `null`. */
  findGrace(token: string): Promise<GraceRecord | null>;
  /** The person a spent token belonged to - reuse detection - or `null`. */
  findUsedBy(token: string): Promise<string | null>;
  /** Ends one session. Returns whether it existed. */
  revokeRefreshToken(token: string): Promise<boolean>;
  /** Reads a session without consuming it (logout must not rotate). */
  peekRefreshToken(token: string): Promise<RefreshSession | null>;
  /** Ends every session of this membership; returns how many there were. */
  revokeAllRefreshTokens(userId: string): Promise<number>;
  /** How many live sessions this membership has. */
  countRefreshTokens(userId: string): Promise<number>;

  /** Counts a real request as activity. `false` when the marker had already expired - that is the idle answer. */
  touchIdle(sid: string): Promise<boolean>;
  /** Whether the session's idle marker is still live. */
  hasIdle(sid: string): Promise<boolean>;
  endIdle(sid: string): Promise<void>;

  /** Every access token issued before this moment is refused on its next use. */
  markRevokedBefore(userId: string): Promise<void>;
  /** The epoch-ms set by `markRevokedBefore`, or `null` when nothing has revoked this person's tokens recently. */
  revokedBefore(userId: string): Promise<number | null>;

  /**
   * Takes an attempt slot and returns the new count for the window. The window slides with every attempt, as `INCR` then `EXPIRE` did: a counter that outlived
   * its window would turn a five-minute lockout into a permanent one.
   */
  recordLoginFailure(userId: string): Promise<number>;
  /** Gives a slot back after a correct password, so a right guess does not count against the limit. */
  releaseLoginAttempt(userId: string): Promise<void>;
  lockAccount(userId: string): Promise<void>;
  /** Seconds left on the lock, 0 when not locked. */
  lockRemainingSeconds(userId: string): Promise<number>;
  clearLoginFailures(userId: string): Promise<void>;

  saveResetToken(token: string, userId: string): Promise<void>;
  /** Reads and deletes in one step: a reset link works once. */
  consumeResetToken(token: string): Promise<string | null>;

  /**
   * Deletes at most `limit` rows whose expiry has passed and returns how many went. Housekeeping only: every read already refuses an expired row, so this never
   * decides whether a session is honoured.
   */
  sweepExpired(limit: number): Promise<number>;
  /** Whether the store can be reached - what the health check asks. */
  ready(): Promise<boolean>;
  /** Which implementation this is, for a log line and the health payload. */
  readonly kind: 'redis' | 'postgres';
}

let cached: SessionStore | null = null;

/**
 * The store in use. `SESSION_STORE=postgres` in the local profile; the hosted profile leaves it unset and keeps Redis, which is the whole point of the seam - the
 * hosted deployment does not change in the same release as the local one.
 *
 * Loaded lazily so that importing the auth module does not open a connection to either store by itself (the same rule the queue modules follow).
 */
export const sessionStore = (): SessionStore => {
  if (!cached) {
    cached =
      env.SESSION_STORE === 'postgres'
        ? // eslint-disable-next-line @typescript-eslint/no-var-requires
          (require('./session-store.pg') as typeof import('./session-store.pg')).postgresSessionStore()
        : // eslint-disable-next-line @typescript-eslint/no-var-requires
          (require('./session-store.redis') as typeof import('./session-store.redis')).redisSessionStore();
  }
  return cached;
};

/** Tests swap the store (or point it at a scratch database); production never calls this. */
export const setSessionStore = (store: SessionStore | null): void => {
  cached = store;
};
