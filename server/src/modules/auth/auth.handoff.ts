import crypto from 'crypto';
import { env } from '../../config/env';
import { consumeChallenge, findChallenge, storeChallenge } from '../../shared/challenge';
import { AppError } from '../../shared/errors';
import { originForOrganization, resolveHost } from '../../shared/tenant-hosts';

/**
 * 034 (MVP v1.30 §6 rule 27, §25 L14, research R8): the host never grants access. A complete sign-in on another clinic's
 * address opens no session there: it answers a hand-over — a 32-byte single-use code, kept hashed in Redis for 60
 * seconds and bound to the user and to the address they belong to — and that address redeems it for the session.
 */
const NAMESPACE = 'auth:handoff';
export const HANDOFF_TTL_SECONDS = 60;

export interface Handoff {
  handoff: { url: string; expires_in: number };
}

export const isHandoff = (result: unknown): result is Handoff => typeof result === 'object' && result !== null && 'handoff' in result;

const originOf = (value: string | null | undefined): string | null => {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
};

/**
 * #371: the code lives in the challenge store - the same Redis on a hosted deployment, and the database on a clinic's own machine, which has no Redis at all.
 * A raw `redis.set` here threw from inside the sign-in, so signing in on another clinic's address answered a 500 instead of handing the person over.
 */
interface HandoffRecord { user_id: string; origin: string }

/** True when `origin` is the address of a clinic other than `organizationId` (the main address never is). */
export const isForeignHost = async (origin: string | null | undefined, organizationId: string): Promise<boolean> => {
  if (!origin) return false;
  const resolved = await resolveHost(origin);
  return !!resolved && resolved.organization_id !== organizationId;
};

/** A hand-over to the user's own address when they signed in on another clinic's, else null. */
export const handoffFor = async (user: { id: string; organization_id: string }, origin: string | null | undefined): Promise<Handoff | null> => {
  if (!(await isForeignHost(origin, user.organization_id))) return null;
  const target = (await originForOrganization(user.organization_id)) ?? (originOf(env.CLIENT_URL) as string);
  const code = crypto.randomBytes(32).toString('base64url');
  await storeChallenge<HandoffRecord>(NAMESPACE, code, { user_id: user.id, origin: target }, HANDOFF_TTL_SECONDS);
  return { handoff: { url: `${target}/auth/handoff#code=${code}`, expires_in: HANDOFF_TTL_SECONDS } };
};

/**
 * Reads a code without spending it (todo-later 652): the address it was minted for may look who it signs in before the person confirms with *Continue* - the page
 * never signs anyone in from a link alone, so a link someone else made (a code for THEIR account) cannot sign a visitor into it unasked. A code from another address,
 * spent or expired is the same one answer as for redeeming; nothing is consumed and nothing changes.
 */
export const peekHandoff = async (code: string, origin: string | null | undefined): Promise<string> => {
  const stored = await findChallenge<HandoffRecord>(NAMESPACE, code);
  if (!stored || originOf(origin) !== stored.origin) throw new AppError(401, 'errors.handoff_invalid', { code: 'handoff_invalid' });
  return stored.user_id;
};

/** Consumes a code on the address it was minted for; anything else (spent, expired, other address) is one answer. */
export const consumeHandoff = async (code: string, origin: string | null | undefined): Promise<string> => {
  const stored = await consumeChallenge<HandoffRecord>(NAMESPACE, code);
  if (!stored || originOf(origin) !== stored.origin) throw new AppError(401, 'errors.handoff_invalid', { code: 'handoff_invalid' });
  return stored.user_id;
};
