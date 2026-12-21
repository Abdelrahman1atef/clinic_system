import { AppError } from '../../shared/errors';
import { consumeChallenge, issueChallenge } from '../../shared/challenge';

/**
 * 035 (MVP v1.31 §6 rule 29, research R5): the clinic chooser after a proven password — a single-use token valid 5
 * minutes, bound to the person and to the memberships offered (stored hashed, like refresh tokens). Choosing then runs
 * the ordinary sign-in of that membership (second factor, hand-over).
 *
 * #371: the token lives in the challenge store, not in a raw Redis call. On a hosted deployment that is the same Redis; on a clinic's own machine it is the
 * database, because that machine has no Redis at all - and a raw `redis.set` here threw `RedisNotInProfileError` from inside the sign-in, which is how a
 * person with two clinics got a 500 instead of the chooser.
 */
export const CHOICE_TTL_SECONDS = 5 * 60;
const NAMESPACE = 'auth:choose';

interface ChoiceRecord {
  identity_id: string;
  user_ids: string[];
}

export const issueChoice = async (identityId: string, userIds: string[]): Promise<string> => {
  const record: ChoiceRecord = { identity_id: identityId, user_ids: userIds };
  return issueChallenge(NAMESPACE, record, CHOICE_TTL_SECONDS);
};

/** Spends the token (one use) and returns the chosen membership's id — any mismatch is one answer, `choice_invalid`. */
export const consumeChoice = async (token: string, userId: string): Promise<{ identityId: string; userId: string }> => {
  const record = await consumeChallenge<ChoiceRecord>(NAMESPACE, token);
  if (!record || !record.user_ids.includes(userId)) throw new AppError(400, 'errors.choice_invalid', { code: 'choice_invalid' });
  return { identityId: record.identity_id, userId };
};
