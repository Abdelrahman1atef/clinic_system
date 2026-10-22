import crypto from 'crypto';
import i18next from 'i18next';
import redis from '../../config/redis';
import { sendMail } from '../../shared/mailer';
import { appUrlFor } from '../../shared/app-url';

/**
 * 031 (MVP v1.26 §6 rule 25; research R13): the invitation link of an invited user. The token lives only in the e-mail;
 * Redis keeps its SHA-256 → user id for 72 hours, and the user's current hash so a new link (or a deactivation) kills
 * the old one. Accepting consumes it.
 */
export const INVITATION_TTL_HOURS = 72;
const TTL_SECONDS = INVITATION_TTL_HOURS * 60 * 60;
const tokenKey = (hash: string) => `invite:${hash}`;
const userKey = (userId: string) => `invite:user:${userId}`;

const hashOf = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

/** Kills the user's current link, if any. */
export const revokeInvitation = async (userId: string) => {
  const previous = await redis.get(userKey(userId));
  await redis.del(userKey(userId), ...(previous ? [tokenKey(previous)] : []));
};

/** A new single-use token for the user (the previous one stops working). */
export const issueInvitation = async (userId: string): Promise<string> => {
  await revokeInvitation(userId);
  const token = crypto.randomBytes(32).toString('base64url');
  const hash = hashOf(token);
  await redis.multi().set(tokenKey(hash), userId, 'EX', TTL_SECONDS).set(userKey(userId), hash, 'EX', TTL_SECONDS).exec();
  return token;
};

/**
 * Takes the token (single use): read and deleted in one step, so of two requests with the same link only one gets the
 * user (audit 2026-10-19 — read-then-delete let both set a password and sign in). `null` when it is not on file.
 */
export const takeInvitation = async (token: string): Promise<string | null> => {
  const userId = await redis.getdel(tokenKey(hashOf(token)));
  if (userId) await redis.del(userKey(userId));
  return userId;
};

/**
 * 035 (§6 rule 32): the link's user without spending it — a person who already has an account proves their password
 * first, and a mistyped password must not cost them the link. Taking it (above) stays the single-use step.
 */
export const peekInvitation = (token: string): Promise<string | null> => redis.get(tokenKey(hashOf(token)));

/** 035 (§6 rule 33): the old address is told that the sign-in e-mail changed (in the clinic's language). */
export const sendSignInEmailNotice = async (oldEmail: string, newEmail: string, locale: string | null | undefined) => {
  const t = i18next.getFixedT(locale === 'en' ? 'en' : 'ar') as unknown as (key: string, options?: Record<string, unknown>) => string;
  await sendMail({ to: oldEmail, subject: t('mail.sign_in_email_subject'), text: t('mail.sign_in_email_body', { email: newEmail }), kind: 'sign_in_email_changed' });
};

/** The e-mail with the link, in the clinic's language (035: "sign in to accept" for a person who already has an account). */
export const sendInvitation = async (
  user: { email: string; first_name: string; last_name: string },
  clinic: { id: string; name: string; name_ar: string | null; locale: string },
  token: string,
  existingAccount = false
) => {
  const language = clinic.locale === 'en' ? 'en' : 'ar';
  const t = i18next.getFixedT(language) as unknown as (key: string, options?: Record<string, unknown>) => string;
  const clinicName = language === 'ar' && clinic.name_ar ? clinic.name_ar : clinic.name;
  // 034 (§25 L16): the link opens the clinic's own address.
  const link = `${await appUrlFor(clinic.id)}/invite?token=${token}`;
  const text = [
    t('mail.invite_greeting', { name: `${user.first_name} ${user.last_name}`.trim() }),
    '',
    t(existingAccount ? 'mail.invite_existing_body' : 'mail.invite_body', { clinic: clinicName, hours: INVITATION_TTL_HOURS }),
    link,
    '',
    t('mail.invite_ignore'),
  ].join('\n');
  await sendMail({ to: user.email, subject: t('mail.invite_subject', { clinic: clinicName }), text, kind: existingAccount ? 'staff_invitation_existing' : 'staff_invitation' });
};
