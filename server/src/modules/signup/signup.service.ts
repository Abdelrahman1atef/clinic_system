import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import i18next from 'i18next';
import redis from '../../config/redis';
import { env } from '../../config/env';
import { AppError } from '../../shared/errors';
import { sendMail } from '../../shared/mailer';
import { canonicalPhone } from '../../shared/phone';
import { operatingCountry } from '../../shared/operating-countries';
import * as authService from '../auth/auth.service';
import type { SessionContext, ResetMeta } from '../auth/auth.service';
import * as specialtyService from '../specialty/specialty.service';
import * as tenantService from '../platform-tenant/platform-tenant.service';
import * as repo from './signup.repository';

/**
 * 031 (MVP v1.26 §26 G21; research R10–R12): self-service sign-up. A sign-up is kept as a pending row (the password as
 * a bcrypt hash, the e-mailed token as its SHA-256) until its single-use link is opened - the link is good for 24 hours and the
 * row outlives it, so a late return resumes instead of retyping (T138-01); then the clinic
 * is provisioned as a trial through the console's own routine, the Owner's password is the one chosen at sign-up, a lead
 * (source *trial*) is linked, and the Owner is signed in — or first asked to set up the second factor every Owner needs.
 */
export const TOKEN_TTL_HOURS = 24;

/**
 * 079 WP-24 T138-01: how long a pending sign-up is kept after its link expires, so somebody who comes back late resumes
 * from the same row instead of retyping what they entered. A pending row holds a name, a phone, a specialty and a bcrypt
 * hash, and it is not a clinic yet - so this is a retention clock on a person who is not a customer, and WP-24's spec §9
 * leaves its length to the owner. Until he sets one the row is kept this long past its link, and the daily job then
 * removes it: the number is one constant, so his answer changes one line.
 */
export const PENDING_RETENTION_DAYS = 7;
const VERIFIED_KEY = (hash: string) => `signup:verified:${hash}`;

let enabledOverride: boolean | undefined;
/** Test seam: turn sign-up on/off without restarting (G26). */
export const setSignupEnabled = (value: boolean | undefined) => {
  enabledOverride = value;
};
export const signupEnabled = () => enabledOverride ?? env.SIGNUP_ENABLED;

const hashOf = (token: string) => crypto.createHash('sha256').update(token).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');

export interface SignupInput {
  clinic_name: string;
  clinic_name_ar?: string | null;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  password: string;
  country: string;
  city: string;
  specialty: string;
  terms_version: string;
  accept_terms: true;
  language?: 'ar' | 'en' | null;
  attribution?: Record<string, unknown> | null;
  /** 049 (MVP v1.47 §5 SR8): "Do you also treat patients?" — the Owner is created a provider. */
  owner_is_provider?: boolean | null;
}

/** `GET /api/public/signup` — what the sign-up page sends back unchanged (a stale copy is refused as `terms_version`). */
export const options = () => ({ terms_version: env.TERMS_VERSION, link_hours: TOKEN_TTL_HOURS });

const fieldError = (field: string, key: string) => new AppError(400, 'errors.validation_error', [{ field, key }]);

const sendLink = async (to: string, name: string, token: string, language: string) => {
  const t = i18next.getFixedT(language === 'en' ? 'en' : 'ar') as unknown as (key: string, options?: Record<string, unknown>) => string;
  const link = `${env.CLIENT_URL.replace(/\/$/, '')}/signup/verify?token=${token}`;
  const text = [t('mail.signup_greeting', { name }), '', t('mail.signup_body', { hours: TOKEN_TTL_HOURS }), link, '', t('mail.signup_ignore')].join('\n');
  await sendMail({ to, subject: t('mail.signup_subject'), text, kind: 'signup_verify' });
};

/** `POST /api/public/signup` — answers only `check_email` or `sign_in_instead` (G17, G21). */
export const signup = async (input: SignupInput): Promise<{ status: 'check_email' | 'sign_in_instead' }> => {
  if (input.terms_version !== env.TERMS_VERSION) throw fieldError('terms_version', 'errors.signup_terms_changed');
  const specialty = await specialtyService.publicIdOfSlug(input.specialty.trim());
  if (!specialty || !['available', 'partial'].includes(specialty.status)) throw fieldError('specialty', 'errors.signup_specialty');
  const country = operatingCountry(input.country);
  if (!country) throw fieldError('country', 'errors.signup_country');
  const phone = canonicalPhone(input.phone, country.code);
  if (!phone) throw fieldError('phone', 'validation.phone_format');

  const email = input.email.trim().toLowerCase();
  if (await authService.emailInUse(email)) return { status: 'sign_in_instead' };

  const token = newToken();
  const language = input.language === 'en' ? 'en' : 'ar';
  await repo.upsertPending({
    email_normalized: email,
    clinic_name: input.clinic_name.trim(),
    clinic_name_ar: input.clinic_name_ar?.trim() || null,
    owner_first_name: input.first_name.trim(),
    owner_last_name: input.last_name.trim(),
    phone_e164: phone,
    country: country.code,
    city: input.city.trim(),
    specialty_id: specialty.id,
    password_hash: await bcrypt.hash(input.password, 10),
    terms_version: input.terms_version,
    language,
    attribution: (input.attribution ?? {}) as object,
    // 049 (§26 G21): kept until the link is opened, then passed to provisioning (§25 P15).
    owner_is_provider: input.owner_is_provider === true,
    token_hash: hashOf(token),
    expires_at: new Date(Date.now() + TOKEN_TTL_HOURS * 60 * 60 * 1000),
  });
  await sendLink(email, `${input.first_name} ${input.last_name}`.trim(), token, language);
  return { status: 'check_email' };
};

/** `POST /api/public/signup/resend` — a new link for a pending sign-up; the same answer whatever the e-mail (no probing). */
export const resend = async (rawEmail: string): Promise<{ status: 'check_email' }> => {
  const pending = await repo.findByEmail(rawEmail.trim().toLowerCase());
  if (pending) {
    const token = newToken();
    await repo.replaceToken(pending.id, hashOf(token), new Date(Date.now() + TOKEN_TTL_HOURS * 60 * 60 * 1000));
    await sendLink(pending.email_normalized, `${pending.owner_first_name} ${pending.owner_last_name}`, token, pending.language);
  }
  return { status: 'check_email' };
};

/** A URL-safe slug from the clinic's name, made unique with a short random tail when needed. */
export const slugFor = async (name: string, taken: (slug: string) => Promise<boolean>): Promise<string> => {
  const base = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 30)
    .replace(/^-+|-+$/g, ''); // after the cut too: an address name never ends with a hyphen
  const start = base.length >= 3 ? base : 'clinic';
  if (!(await taken(start))) return start;
  for (let i = 0; i < 5; i += 1) {
    const candidate = `${start.slice(0, 34)}-${crypto.randomBytes(3).toString('hex').slice(0, 4)}`;
    if (!(await taken(candidate))) return candidate;
  }
  return `clinic-${crypto.randomBytes(6).toString('hex')}`;
};

/** `POST /api/public/signup/verify` — provisions the trial clinic and signs the Owner in (G21). */
export const verify = async (token: string, ctx: SessionContext, meta: ResetMeta) => {
  const hash = hashOf(token);
  const pending = await repo.findByTokenHash(hash);
  if (!pending) {
    if (await redis.get(VERIFIED_KEY(hash))) return { status: 'already_verified' as const };
    throw fieldError('token', 'errors.signup_token_invalid');
  }
  // A link that ran out is not a sign-up that never existed: the row is still here, so the refusal says so and the way back is
  // `resend` with the same e-mail, which mints a new link for this same row (T138-01).
  // The refusal a screen can act on: the message is for the person, the code is for the page that has to offer the way back (T138-02).
  if (pending.expires_at.getTime() < Date.now()) {
    throw new AppError(400, 'errors.validation_error', [{ field: 'token', key: 'errors.signup_link_expired', code: 'signup_link_expired' }]);
  }
  if (await authService.emailInUse(pending.email_normalized)) {
    await repo.remove(pending.id);
    return { status: 'sign_in_instead' as const };
  }

  const country = operatingCountry(pending.country);
  if (!country) throw fieldError('token', 'errors.signup_token_invalid');
  const dental = await specialtyService.isDental(pending.specialty_id);
  const { owner } = await tenantService.provisionTenant(
    {
      organization: {
        name: pending.clinic_name,
        name_ar: pending.clinic_name_ar,
        slug: await slugFor(pending.clinic_name, tenantService.slugTaken),
        type: dental ? 'dental_clinic' : 'clinic',
        country: country.code,
        currency: country.currency,
        timezone: country.timezone,
        locale: pending.language === 'en' ? 'en' : 'ar',
      },
      // Live walk 2026-10-20: the mobile and city asked at sign-up are the clinic's first contact details (they were
      // dropped — the clinic had no phone for `{{branch_phone}}` and the trial's lead none to call).
      branch: { name: pending.language === 'en' ? 'Main branch' : 'الفرع الرئيسي', code: 'MAIN', country: country.code, phone: pending.phone_e164, city: pending.city },
      owner: { first_name: pending.owner_first_name, last_name: pending.owner_last_name, email: pending.email_normalized, phone: pending.phone_e164, is_provider: pending.owner_is_provider },
      trial: true,
      specialties: [{ specialty_id: pending.specialty_id, is_primary: true }],
    },
    null,
    { ownerPasswordHash: pending.password_hash, source: 'signup' }
  );
  await repo.remove(pending.id);
  await redis.set(VERIFIED_KEY(hash), '1', 'EX', TOKEN_TTL_HOURS * 60 * 60);
  return authService.signInAfterPasswordSet(owner.id, ctx, meta, 'signup_verified');
};

/** The daily job (`trials-tick`): pending sign-ups kept past their link's expiry for longer than the retention above. */
export const cleanupExpired = (now: Date = new Date()) =>
  repo.deleteExpiredBefore(new Date(now.getTime() - PENDING_RETENTION_DAYS * 24 * 60 * 60 * 1000));
