/**
 * 026 (R31): the registration rules of §7 as pure field checks, extracted from `patient.validator.ts` (express
 * validator chains call these so HTTP behaviour never changes) and reused — unchanged — by the patient-import row
 * checker (`patient-import.rows.ts`, US5), which validates a spreadsheet row the same way the API validates a
 * request body, with no Express request in sight.
 *
 * Each check takes the value already trimmed/typed as the caller needs and returns `null` (valid) or a
 * `{ key, params? }` translation-key failure — the same shape `shared/validation.ts` `msg()` produces, so a
 * validator wraps a check with `.custom(...)` and keeps its existing `.withMessage(...)`.
 */
import { GENDERS, BLOOD_TYPE_LITERALS, PREFERRED_LANGUAGES, REFERRAL_SOURCES, type BloodTypeLiteral } from './patient.constants';
import { isCountryCode } from '../../shared/countries';
import { canonicalPhone } from '../../shared/phone';
import { isoDate } from '../../shared/time';

export interface RuleFailure {
  key: string;
  params?: Record<string, string | number>;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A required name (first/last): non-empty, at most `max` characters. */
export const checkRequiredName = (value: unknown, field: string, max = 100): RuleFailure | null => {
  if (typeof value !== 'string' || value.trim() === '') return { key: 'validation.required', params: { field } };
  if (value.length > max) return { key: 'validation.max_length', params: { field, max } };
  return null;
};

/** An optional string field: valid when absent/empty, otherwise at most `max` characters. */
export const checkOptionalString = (value: unknown, field: string, max: number): RuleFailure | null => {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') return { key: 'validation.invalid_value', params: { field } };
  if (value.length > max) return { key: 'validation.max_length', params: { field, max } };
  return null;
};

/** An e-mail address: valid when absent/empty. */
export const checkEmail = (value: unknown, field = 'email'): RuleFailure | null => {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !EMAIL_PATTERN.test(value)) return { key: 'validation.invalid_email', params: { field } };
  return null;
};

/** §7 (v1.16): an ISO 3166-1 alpha-2 nationality code; valid when absent/empty. */
export const checkNationality = (value: unknown, field = 'nationality'): RuleFailure | null => {
  if (value === undefined || value === null || value === '') return null;
  const code = typeof value === 'string' ? value.trim().toUpperCase() : value;
  if (!isCountryCode(code)) return { key: 'patient.nationality_unknown', params: { field } };
  return null;
};

/** A gender value (one of the `Gender` enum literals); required for registration (relaxed for imports, R31/D21). */
export const checkGender = (value: unknown, field = 'gender'): RuleFailure | null => {
  if (!(GENDERS as readonly string[]).includes(value as string)) {
    return { key: 'validation.invalid_value', params: { field, values: GENDERS.join(', ') } };
  }
  return null;
};

/** A blood type literal; valid when absent/empty. */
export const checkBloodType = (value: unknown, field = 'blood_type'): RuleFailure | null => {
  if (value === undefined || value === null || value === '') return null;
  if (!(BLOOD_TYPE_LITERALS as readonly string[]).includes(value as BloodTypeLiteral)) {
    return { key: 'validation.invalid_value', params: { field, values: BLOOD_TYPE_LITERALS.join(', ') } };
  }
  return null;
};

/** A preferred-language code (`en`/`ar`); valid when absent/empty. */
export const checkPreferredLanguage = (value: unknown, field = 'preferred_language'): RuleFailure | null => {
  if (value === undefined || value === null || value === '') return null;
  if (!(PREFERRED_LANGUAGES as readonly string[]).includes(value as string)) {
    return { key: 'validation.invalid_value', params: { field, values: PREFERRED_LANGUAGES.join(', ') } };
  }
  return null;
};

/** A referral-source literal; valid when absent/empty. */
export const checkReferralSource = (value: unknown, field = 'referral_source'): RuleFailure | null => {
  if (value === undefined || value === null || value === '') return null;
  if (!(REFERRAL_SOURCES as readonly string[]).includes(value as string)) {
    return { key: 'validation.invalid_value', params: { field, values: REFERRAL_SOURCES.join(', ') } };
  }
  return null;
};

/**
 * A date of birth (or an import's registration date): a valid ISO date not after `today`. `required`: missing/empty fails
 * too (registration). 048 (MVP v1.46 §7 `date_of_birth` row, §21 Patient 6): `today` is the clinic's calendar day
 * (`YYYY-MM-DD`, its organisation's time zone) and the date is read as its calendar day, as stored — comparing UTC
 * midnight with the clock refused today's date until 03:00 in Riyadh. No lower limit (owner decision D3).
 */
export const checkDateOfBirth = (value: unknown, field: string, required: boolean, today: string): RuleFailure | null => {
  if (value === undefined || value === null || value === '') {
    return required ? { key: 'validation.required', params: { field } } : null;
  }
  const date = value instanceof Date ? value : new Date(value as string);
  if (Number.isNaN(date.getTime())) return { key: 'validation.invalid_date', params: { field } };
  if (isoDate(date) > today) return { key: 'validation.future_date', params: { field } };
  return null;
};

/** The format `shared/validation.ts` `phone()` checks against — separators (space, dash, dot, brackets) ignored. */
const PHONE_PATTERN = /^\+?[0-9]{8,15}$/;
const PHONE_SEPARATORS = /[\s\-().]/g;

/**
 * A phone number's *format* (§7 rule 3): 8–15 digits with an optional leading `+`, separators ignored.
 * `required`: missing/empty fails too (`phone` on registration).
 */
export const checkPhoneFormat = (value: unknown, field: string, required = true): RuleFailure | null => {
  if (value === undefined || value === null || value === '') {
    return required ? { key: 'validation.required', params: { field } } : null;
  }
  if (typeof value !== 'string' || !PHONE_PATTERN.test(value.replace(PHONE_SEPARATORS, ''))) {
    return { key: 'validation.phone_format', params: { field } };
  }
  return null;
};

/** The canonical (E.164-ish) form used for matching — `shared/phone.ts`, re-exported so callers need one import. */
export const canonicalPhoneOf = (raw: string, countryIso?: string | null): string | null => canonicalPhone(raw, countryIso);
