import crypto from 'crypto';
import redis from '../config/redis';

/**
 * 028 (research R5, R7): the short-lived challenge between a correct password and the second step of a sign-in — an
 * opaque token whose SHA-256 is the Redis key (the raw token is never stored), five minutes to live, single use.
 * Shared by the platform realm (namespace `platform`, 027) and clinic sign-in (namespace `clinic`, 028) and by passkey
 * ceremonies (purpose `passkey`).
 */
export const CHALLENGE_TTL_SECONDS = 5 * 60;

export type ChallengePurpose = 'code' | 'factor_setup' | 'passkey';

const hash = (token: string): string => crypto.createHash('sha256').update(token).digest('hex');
const keyOf = (namespace: string, token: string): string => `${namespace}:challenge:${hash(token)}`;

export const newChallengeToken = (bytes = 32): string => crypto.randomBytes(bytes).toString('base64url');

/** Stores `payload` under an existing token. */
export const storeChallenge = async <T extends object>(namespace: string, token: string, payload: T, ttl = CHALLENGE_TTL_SECONDS): Promise<void> => {
  await redis.set(keyOf(namespace, token), JSON.stringify(payload), 'EX', ttl);
};

/**
 * Stores `payload` only when the key is empty: true when this caller created it, false when someone already had. `SET NX` is
 * the point - a read followed by a write lets two callers that both saw an empty slot each write, and the second write strands
 * the first (#98).
 */
export const storeChallengeIfAbsent = async <T extends object>(namespace: string, token: string, payload: T, ttl = CHALLENGE_TTL_SECONDS): Promise<boolean> =>
  (await redis.set(keyOf(namespace, token), JSON.stringify(payload), 'EX', ttl, 'NX')) === 'OK';

/** Creates a token and stores `payload` under it. */
export const issueChallenge = async <T extends object>(namespace: string, payload: T, ttl = CHALLENGE_TTL_SECONDS): Promise<string> => {
  const token = newChallengeToken();
  await storeChallenge(namespace, token, payload, ttl);
  return token;
};

export const findChallenge = async <T extends object>(namespace: string, token: string): Promise<T | null> => {
  const raw = await redis.get(keyOf(namespace, token));
  return raw ? (JSON.parse(raw) as T) : null;
};

/** Replaces the payload and keeps the remaining lifetime (e.g. the generated secret is held on the challenge). */
export const updateChallenge = async <T extends object>(namespace: string, token: string, payload: T): Promise<void> => {
  const key = keyOf(namespace, token);
  const ttl = await redis.ttl(key);
  if (ttl > 0) await redis.set(key, JSON.stringify(payload), 'EX', ttl);
};

/** Reads and deletes in one step: a second caller gets null (single use). */
export const consumeChallenge = async <T extends object>(namespace: string, token: string): Promise<T | null> => {
  const raw = await redis.getdel(keyOf(namespace, token));
  return raw ? (JSON.parse(raw) as T) : null;
};

export const deleteChallenge = async (namespace: string, token: string): Promise<void> => {
  await redis.del(keyOf(namespace, token));
};
