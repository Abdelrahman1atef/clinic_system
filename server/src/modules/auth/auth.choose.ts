import crypto from 'crypto';
import redis from '../../config/redis';
import { AppError } from '../../shared/errors';
import { hashToken } from './auth.constants';

/**
 * 035 (MVP v1.31 §6 rule 29, research R5): the clinic chooser after a proven password — a single-use token valid 5
 * minutes, bound to the person and to the memberships offered (stored hashed, like refresh tokens). Choosing then runs
 * the ordinary sign-in of that membership (second factor, hand-over).
 */
export const CHOICE_TTL_SECONDS = 5 * 60;
const CHOICE_KEY = (hash: string) => `auth:choose:${hash}`;

interface ChoiceRecord {
  identity_id: string;
  user_ids: string[];
}

export const issueChoice = async (identityId: string, userIds: string[]): Promise<string> => {
  const token = crypto.randomBytes(32).toString('base64url');
  const record: ChoiceRecord = { identity_id: identityId, user_ids: userIds };
  await redis.set(CHOICE_KEY(hashToken(token)), JSON.stringify(record), 'EX', CHOICE_TTL_SECONDS);
  return token;
};

/** Spends the token (one use) and returns the chosen membership's id — any mismatch is one answer, `choice_invalid`. */
export const consumeChoice = async (token: string, userId: string): Promise<{ identityId: string; userId: string }> => {
  const raw = await redis.getdel(CHOICE_KEY(hashToken(token)));
  const record = raw ? (JSON.parse(raw) as ChoiceRecord) : null;
  if (!record || !record.user_ids.includes(userId)) throw new AppError(400, 'errors.choice_invalid', { code: 'choice_invalid' });
  return { identityId: record.identity_id, userId };
};
