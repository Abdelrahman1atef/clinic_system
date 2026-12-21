import crypto from 'crypto';
import { env } from '../config/env';
import type { ChallengeStore } from './challenge-store';

/**
 * 028 (research R5, R7): the short-lived challenge between a correct password and the second step of a sign-in — an
 * opaque token whose SHA-256 is the store's key (the raw token is never stored), five minutes to live, single use.
 * Shared by the platform realm (namespace `platform`, 027) and clinic sign-in (namespace `clinic`, 028) and by passkey
 * ceremonies (purpose `passkey`).
 *
 * 079 (#360): **where they live is now a seam.** The hosted profile keeps them in Redis and a clinic's machine has no Redis; until this seam existed, the
 * clinic's Owner could not finish a first sign-in - `env.ts` forces `MFA_ENFORCE_PRIVILEGED` in production, a new Owner has no factor, so the API stored a
 * `factor_setup` challenge and answered `500` from a Redis that was not there. `CHALLENGE_STORE=postgres` selects `challenge.pg.ts`, and the local profile sets
 * it, so a clinic install reads as one configuration rather than one place where the pattern was broken by hand.
 *
 * Nothing above this line knows which store it got, and every exported function here keeps the signature it had.
 */
export const CHALLENGE_TTL_SECONDS = 5 * 60;

export type ChallengePurpose = 'code' | 'factor_setup' | 'passkey';

const hash = (token: string): string => crypto.createHash('sha256').update(token).digest('hex');
const keyOf = (namespace: string, token: string): string => `${namespace}:challenge:${hash(token)}`;

let cached: ChallengeStore | null = null;

const store = (): ChallengeStore => {
  if (!cached) {
    cached =
      env.CHALLENGE_STORE === 'postgres'
        ? // eslint-disable-next-line @typescript-eslint/no-var-requires
          (require('./challenge.pg') as { postgresChallenges: () => ChallengeStore }).postgresChallenges()
        : // eslint-disable-next-line @typescript-eslint/no-var-requires
          (require('./challenge.redis') as { redisChallenges: () => ChallengeStore }).redisChallenges();
  }
  return cached;
};

/** Tests swap the store; production never calls this. */
export const setChallengeStore = (value: ChallengeStore | null): void => {
  cached = value;
};

export const newChallengeToken = (bytes = 32): string => crypto.randomBytes(bytes).toString('base64url');

/** Stores `payload` under an existing token. */
export const storeChallenge = async <T extends object>(namespace: string, token: string, payload: T, ttl = CHALLENGE_TTL_SECONDS): Promise<void> => {
  await store().store(keyOf(namespace, token), payload, ttl);
};

/**
 * Stores `payload` only when the key is empty: true when this caller created it, false when someone already had. The atomicity is the point - a read followed by
 * a write lets two callers that both saw an empty slot each write, and the second write strands the first (#98).
 */
export const storeChallengeIfAbsent = async <T extends object>(namespace: string, token: string, payload: T, ttl = CHALLENGE_TTL_SECONDS): Promise<boolean> =>
  store().storeIfAbsent(keyOf(namespace, token), payload, ttl);

/** Creates a token and stores `payload` under it. */
export const issueChallenge = async <T extends object>(namespace: string, payload: T, ttl = CHALLENGE_TTL_SECONDS): Promise<string> => {
  const token = newChallengeToken();
  await storeChallenge(namespace, token, payload, ttl);
  return token;
};

export const findChallenge = async <T extends object>(namespace: string, token: string): Promise<T | null> =>
  (await store().find(keyOf(namespace, token))) as T | null;

/** Replaces the payload and keeps the remaining lifetime (e.g. the generated secret is held on the challenge). */
export const updateChallenge = async <T extends object>(namespace: string, token: string, payload: T): Promise<void> => {
  await store().update(keyOf(namespace, token), payload);
};

/** Reads and deletes in one step: a second caller gets null (single use). */
export const consumeChallenge = async <T extends object>(namespace: string, token: string): Promise<T | null> =>
  (await store().consume(keyOf(namespace, token))) as T | null;

export const deleteChallenge = async (namespace: string, token: string): Promise<void> => {
  await store().remove(keyOf(namespace, token));
};

/** Housekeeping for the database store: Redis expires on its own and answers 0. */
export const sweepExpiredChallenges = (): Promise<number> => store().sweepExpired();
