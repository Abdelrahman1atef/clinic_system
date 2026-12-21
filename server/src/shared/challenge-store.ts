/**
 * 079 (#360): the seam under `shared/challenge.ts`, the way `SessionStore` is the seam under `shared/auth/session-store.ts`.
 *
 * A challenge is the short-lived, single-use token between a correct password and the second step of a sign-in: the clinic realm's factor code or factor
 * enrolment, the platform console's, and a passkey ceremony. The hosted profile keeps them in Redis; a clinic's machine has no Redis at all, and until this seam
 * existed its Owner could not finish a first sign-in - the API answered `500` from `storeChallenge`.
 *
 * Two of these operations are only correct when they are atomic, and both are named rather than assembled from primitives for that reason:
 *
 * - `storeIfAbsent` is `SET NX`: two callers that both read an empty slot and then write must not both win, or one caller's secret strands the other's.
 * - `consume` is `GETDEL`, and in the database it is a single `DELETE ... RETURNING`: two callers that both read a live challenge must not both be handed it, or
 *   a factor can be enrolled twice from one challenge.
 *
 * `remove` and `store` are the plain operations. `sweepExpired` is housekeeping: every read already filters on the expiry, so it never decides whether a challenge
 * is honoured.
 */
export interface ChallengeStore {
  /** Which implementation this is, for a log line and for the tests. */
  readonly kind: 'redis' | 'postgres';
  /** Stores the payload under the key, replacing whatever was there, with a fresh lifetime. */
  store(key: string, payload: object, ttlSeconds: number): Promise<void>;
  /** Stores only when the key is empty; `true` when this caller created it. */
  storeIfAbsent(key: string, payload: object, ttlSeconds: number): Promise<boolean>;
  /** The payload, or `null` when the key is unknown or has expired. */
  find(key: string): Promise<object | null>;
  /** Replaces the payload and keeps the remaining lifetime. */
  update(key: string, payload: object): Promise<void>;
  /** Reads and deletes in one step; a second caller gets `null`. */
  consume(key: string): Promise<object | null>;
  remove(key: string): Promise<void>;
  /** Deletes the keys whose lifetime has passed and returns how many went. */
  sweepExpired(): Promise<number>;
}
