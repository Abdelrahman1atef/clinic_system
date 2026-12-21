import crypto from 'crypto';
import redis, { redisConfigured } from '../config/redis';
import { env } from '../config/env';

/**
 * 031 (MVP v1.26 §26 G15, research R5): the public site's bot check — a proof-of-work puzzle in the ALTCHA manner,
 * issued and verified here with no outside service, cookie or stored state until it is used. The server picks a secret
 * number `n ≤ max_number`, publishes `sha256(salt + n)` and signs the puzzle; the browser finds `n` by trying numbers;
 * a write sends the puzzle back with the number. A solved puzzle is remembered until it expires, so it works once.
 */
export const CHALLENGE_TTL_SECONDS = 5 * 60;
const USED_KEY = (id: string) => `pow:used:${id}`;

export interface Challenge {
  id: string;
  algorithm: 'SHA-256';
  salt: string;
  challenge: string;
  max_number: number;
  expires_at: number;
  signature: string;
}

export interface Solution extends Omit<Challenge, 'algorithm'> {
  number: number;
}

const sha256 = (text: string) => crypto.createHash('sha256').update(text).digest('hex');

const sign = (c: Omit<Challenge, 'signature' | 'algorithm'>) =>
  crypto.createHmac('sha256', env.PUBLIC_CHALLENGE_SECRET).update(`${c.id}|${c.salt}|${c.challenge}|${c.max_number}|${c.expires_at}`).digest('hex');

export const issueChallenge = (options: { maxNumber?: number; now?: number } = {}): Challenge => {
  const maxNumber = options.maxNumber ?? env.POW_MAX_NUMBER;
  const id = crypto.randomUUID();
  const salt = crypto.randomBytes(12).toString('hex');
  const secret = crypto.randomInt(0, maxNumber + 1);
  const unsigned = {
    id,
    salt,
    challenge: sha256(`${salt}${secret}`),
    max_number: maxNumber,
    expires_at: (options.now ?? Date.now()) + CHALLENGE_TTL_SECONDS * 1000,
  };
  return { ...unsigned, algorithm: 'SHA-256', signature: sign(unsigned) };
};

const sameHex = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

const wellFormed = (s: Partial<Solution> | undefined): s is Solution =>
  !!s &&
  typeof s.id === 'string' && /^[0-9a-f-]{36}$/.test(s.id) &&
  typeof s.salt === 'string' && /^[0-9a-f]{1,64}$/.test(s.salt) &&
  typeof s.challenge === 'string' && /^[0-9a-f]{64}$/.test(s.challenge) &&
  typeof s.signature === 'string' && /^[0-9a-f]{64}$/.test(s.signature) &&
  Number.isInteger(s.max_number) && Number.isInteger(s.expires_at) && Number.isInteger(s.number) &&
  (s.number as number) >= 0 && (s.number as number) <= (s.max_number as number);

/** True when the puzzle is ours, unexpired, solved and not used before (it is then marked used). */
export const verifySolution = async (solution: Partial<Solution> | undefined, now: number = Date.now()): Promise<boolean> => {
  if (!wellFormed(solution)) return false;
  const { id, salt, challenge, max_number, expires_at, number, signature } = solution;
  if (expires_at <= now) return false;
  if (!sameHex(sign({ id, salt, challenge, max_number, expires_at }), signature)) return false;
  if (sha256(`${salt}${number}`) !== challenge) return false;
  // #370: a used puzzle is recorded nowhere on a profile with no Redis, so a second use could not be caught. Refused rather than accepted twice - and the
  // public site is not served there at all (`capabilities.publicSite` is false on a local profile), so this costs no one a form they can reach.
  if (!redisConfigured()) return false;
  const ttl = Math.max(1, Math.ceil((expires_at - now) / 1000));
  return (await redis.set(USED_KEY(id), '1', 'EX', ttl, 'NX')) === 'OK';
};
