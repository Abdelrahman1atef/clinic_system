import { body, param, query, ValidationChain } from 'express-validator';
import { clinicDigits } from './currency-context';
import { hasAtMostDigits } from './currency-units';

/**
 * Message payload attached to every validation rule. The validate middleware
 * resolves `key` through i18next and interpolates the localised field label.
 */
export interface ValidationMessage {
  key: string;
  field: string;
  params?: Record<string, string | number>;
}

export const msg = (key: string, field: string, params?: Record<string, string | number>): ValidationMessage => ({
  key,
  field,
  params,
});

const PHONE_PATTERN = /^\+?[0-9]{8,15}$/;
const PASSWORD_LOWER = /[a-z]/;
const PASSWORD_UPPER = /[A-Z]/;
const PASSWORD_DIGIT = /[0-9]/;

/** §6 rule 7 as a predicate — for a check that depends on the case (035: only a new person chooses a password). */
export const isStrongPassword = (value: string): boolean =>
  value.length >= 8 && PASSWORD_LOWER.test(value) && PASSWORD_UPPER.test(value) && PASSWORD_DIGIT.test(value);

export const uuidParam = (name = 'id'): ValidationChain =>
  param(name).isUUID().withMessage(msg('validation.invalid_uuid', name));

export const uuidBody = (field: string, optional = false): ValidationChain => {
  const chain = body(field);
  return (optional ? chain.optional({ values: 'null' }) : chain)
    .isUUID()
    .withMessage(msg('validation.invalid_uuid', field));
};

export const requiredString = (field: string, max = 255): ValidationChain =>
  body(field)
    .trim()
    .notEmpty()
    .withMessage(msg('validation.required', field))
    .bail()
    .isLength({ max })
    .withMessage(msg('validation.max_length', field, { max }));

/** 022: a required reason (cancel, refund, credit note) — empty, too short and too long each answer with their own message. */
export const reasonText = (field: string, min = 3, max = 500): ValidationChain =>
  body(field)
    .trim()
    .notEmpty()
    .withMessage(msg('validation.required', field))
    .bail()
    .isLength({ min })
    .withMessage(msg('validation.min_length', field, { min }))
    .bail()
    .isLength({ max })
    .withMessage(msg('validation.max_length', field, { max }));

/**
 * #538: a reason that may be absent. The completion of a visit with nothing recorded needs one, a visit with work does not, and a
 * client that always sends the field sends an empty one - both read as "no reason given", which the service answers with the field
 * error that asks for it.
 */
export const optionalReasonText = (field: string, min = 3, max = 500): ValidationChain =>
  body(field)
    .optional({ values: 'falsy' })
    .trim()
    .isLength({ min })
    .withMessage(msg('validation.min_length', field, { min }))
    .bail()
    .isLength({ max })
    .withMessage(msg('validation.max_length', field, { max }));

export const optionalString = (field: string, max = 255): ValidationChain =>
  body(field)
    .optional({ values: 'null' })
    .trim()
    .isLength({ max })
    .withMessage(msg('validation.max_length', field, { max }));

/**
 * Named on purpose: `scripts/lib/openapi.ts` types a field from the names of its rules, and express-validator's own `.isString()` compiles to an
 * anonymous custom, so a rule written that way carries no name for the generator to read. A named custom of the same predicate does - the same
 * pattern as `isPhone` in `optionalPhone` below.
 */
const isString = (value: unknown): boolean => typeof value === 'string';

/**
 * A free-text field that clears when it is blank: an empty (or whitespace-only) string is stored as `null`, so "cleared it" and "never set it" are one
 * state and a blank field prints nothing. One rule at one layer - the validator - so no service has to rewrite its own payload afterwards.
 */
export const optionalText = (field: string, max = 255): ValidationChain =>
  body(field)
    .optional({ values: 'null' })
    // The type signal the OpenAPI generator reads: a text field is a string, and without a named string rule the published contract lost
    // `{"type":"string"}` on every field that moved to this rule. The only input it rejects is a non-string, which could never have been stored in a
    // string column anyway.
    .custom(isString)
    .withMessage(msg('validation.invalid_value', field))
    .customSanitizer((value) => (typeof value === 'string' ? value.trim() || null : value))
    .custom((value) => value === null || (typeof value === 'string' && value.length <= max))
    .withMessage(msg('validation.max_length', field, { max }));

export const optionalEmail = (field = 'email'): ValidationChain =>
  body(field)
    .optional({ values: 'null' })
    .trim()
    .isEmail()
    .withMessage(msg('validation.invalid_email', field));

export const requiredEmail = (field = 'email'): ValidationChain =>
  body(field)
    .trim()
    .notEmpty()
    .withMessage(msg('validation.required', field))
    .bail()
    .isEmail()
    .withMessage(msg('validation.invalid_email', field));

/** An IANA time zone the runtime knows (`Asia/Riyadh`); audit 2026-10-19 A1-7 — an unknown one broke every zoned job. */
export const isTimeZone = (value: unknown): boolean => {
  if (typeof value !== 'string' || value.length === 0 || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

/** MVP v1.29 §6 rule 26 (audit AUD-04): a person's sign-in e-mail is stored and compared in lower case. */
export const requiredUserEmail = (field = 'email'): ValidationChain => requiredEmail(field).toLowerCase();
export const optionalUserEmail = (field = 'email'): ValidationChain => optionalEmail(field).toLowerCase();

export const enumIn = (field: string, values: readonly string[], optional = true): ValidationChain => {
  const chain = body(field);
  return (optional ? chain.optional({ values: 'null' }) : chain)
    .isIn(values as string[])
    .withMessage(msg('validation.invalid_value', field, { values: values.join(', ') }));
};

export const optionalBoolean = (field: string): ValidationChain =>
  body(field).optional({ values: 'null' }).isBoolean().withMessage(msg('validation.invalid_value', field));

/** Separators people type (spaces, dashes, dots, brackets) are ignored by the format check; the value is
 * stored as typed and compared through its canonical form (MVP v1.5 §7 rule 3, 013 B008-1). */
const PHONE_SEPARATORS = /[\s\-().]/g;
const isPhone = (value: unknown) => typeof value === 'string' && PHONE_PATTERN.test(value.replace(PHONE_SEPARATORS, ''));

/**
 * `optional`: `false` — required; `true` — may be absent or null; `'when-present'` — may be absent, but a
 * sent value (including null or '') must be a phone (updates of a required column, 013 B008-2).
 */
export const phone = (field: string, optional: boolean | 'when-present' = false): ValidationChain => {
  const chain = body(field);
  const required = msg('validation.required', field);
  const base =
    optional === true
      ? chain.optional({ values: 'null' })
      : optional === 'when-present'
        ? chain.optional().notEmpty().withMessage(required).bail()
        : chain.notEmpty().withMessage(required).bail();
  return base.trim().custom(isPhone).withMessage(msg('validation.phone_format', field));
};

/** Live walk 2026-10-20: a contact phone that may be left empty or cleared ('') — but, when given, is a phone number. */
export const optionalPhone = (field: string): ValidationChain =>
  body(field).optional({ values: 'falsy' }).trim().custom(isPhone).withMessage(msg('validation.phone_format', field));

export const strongPassword = (field: string, optional = false): ValidationChain => {
  const chain = body(field);
  const base = optional ? chain.optional({ values: 'null' }) : chain.notEmpty().withMessage(msg('validation.required', field)).bail();
  return base
    .isLength({ min: 8 })
    .withMessage(msg('validation.min_length', field, { min: 8 }))
    .bail()
    .custom((value: string) => PASSWORD_LOWER.test(value) && PASSWORD_UPPER.test(value) && PASSWORD_DIGIT.test(value))
    .withMessage(msg('validation.password_weak', field));
};

export const optionalPastDate = (field: string): ValidationChain =>
  body(field)
    .optional({ values: 'null' })
    .isISO8601()
    .withMessage(msg('validation.invalid_date', field))
    .bail()
    .custom((value: string) => new Date(value).getTime() <= Date.now())
    .withMessage(msg('validation.future_date', field))
    .toDate();

export const optionalStringArray = (field: string): ValidationChain =>
  body(field)
    .optional({ values: 'null' })
    .isArray()
    .withMessage(msg('validation.invalid_value', field))
    .bail()
    .custom((arr: unknown[]) => arr.every((v) => typeof v === 'string'))
    .withMessage(msg('validation.invalid_value', field));

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 24-hour "HH:mm" clock string (spec §5 WorkingHours). */
export const timeString = (field: string, optional = false): ValidationChain => {
  const chain = body(field);
  const base = optional ? chain.optional({ values: 'null' }) : chain.notEmpty().withMessage(msg('validation.required', field)).bail();
  return base.matches(TIME_PATTERN).withMessage(msg('validation.invalid_time', field));
};

/** Minutes since midnight for an "HH:mm" string. */
export const toMinutes = (time: string): number => {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
};

/** Non-empty array of UUIDs (e.g. `role_ids`). */
export const uuidArray = (field: string, min = 1): ValidationChain =>
  body(field)
    .isArray({ min })
    .withMessage(msg(min > 0 ? 'validation.required' : 'validation.invalid_value', field))
    .bail()
    .custom((arr: unknown[]) => arr.every((v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)))
    .withMessage(msg('validation.invalid_uuid', field));

/** Audit CLN-04 / C4-27: the version a clinical write was made at (`updated_at` as the client read it); absent = no check. */
export const expectedUpdatedAt = (): ValidationChain =>
  body('expected_updated_at').optional({ values: 'null' }).isISO8601().withMessage(msg('validation.invalid_date', 'expected_updated_at'));

export const pagination = (): ValidationChain[] => [
  query('skip').optional().isInt({ min: 0 }).withMessage(msg('validation.invalid_value', 'skip')).toInt(),
  query('take').optional().isInt({ min: 1, max: 100 }).withMessage(msg('validation.invalid_value', 'take')).toInt(),
];

/** Keeps only allow-listed keys from a request body (prevents mass assignment). */
export const pick = <T extends Record<string, unknown>>(source: T, allowed: readonly string[]): Partial<T> => {
  const out: Partial<T> = {};
  for (const key of allowed) {
    if (key in source && source[key] !== undefined) {
      (out as Record<string, unknown>)[key] = source[key];
    }
  }
  return out;
};

/** The largest clinic amount (`numeric(13,3)` keeps ten integer digits, as before). */
const CLINIC_MONEY_MAX = 9999999999.999;

/**
 * 045 (MVP v1.43 §12 rule 36; audit FIN-04): a clinic money amount — a number or numeric string, `0 ≤ x ≤ max`, with at most
 * the clinic currency's digits (three for KWD / BHD / OMR / JOD, two for SAR …); more is refused, never truncated.
 * `nullable` lets `null` through (a fee back to the default). In a body by default, or in the query string.
 */
export const clinicMoney = (
  field: string,
  {
    optional = true,
    nullable = false,
    max = CLINIC_MONEY_MAX,
    location = 'body',
    digits = () => clinicDigits(),
  }: {
    optional?: boolean;
    nullable?: boolean;
    max?: number;
    location?: 'body' | 'query';
    /** The digits to allow — the clinic currency's by default; Billing settings passes those of a currency it changes to. */
    digits?: (body: Record<string, unknown> | undefined) => number;
  } = {}
): ValidationChain => {
  const chain = location === 'query' ? query(field) : body(field);
  const present = nullable ? chain.optional({ values: 'undefined' }) : optional ? chain.optional({ values: 'null' }) : chain;
  return present
    .custom((value, { req }) => {
      if (nullable && value === null) return true;
      // The clinic currency's digits, loaded into the request context by `authenticate`.
      if (!hasAtMostDigits(String(value ?? ''), digits(req.body as Record<string, unknown> | undefined)) || Number(value) > max) throw new Error('invalid');
      return true;
    })
    .withMessage(msg('validation.invalid_value', field))
    .customSanitizer((value) => (value === null ? null : Number(String(value).trim())));
};

/**
 * Owner decision 2026-12-29: a clinic fee is a whole number of its currency's units. `0` is free and is a real answer; there is no
 * price between 0 and 1 to charge a patient, and a fee in piastres beside a fee in pounds is a difference nobody notices until the
 * invoice. The digits of the clinic currency are irrelevant here on purpose: "1.00" is a whole number written with its decimals and is
 * accepted, "0.07" is not.
 */
export const clinicWholeMoney = (field: string, { nullable = false }: { nullable?: boolean } = {}): ValidationChain => {
  const chain = body(field);
  const present = nullable ? chain.optional({ values: 'undefined' }) : chain.optional({ values: 'null' });
  return present
    .custom((value) => {
      if (nullable && value === null) return true;
      const text = String(value ?? '').trim();
      if (!/^\d{1,10}(\.0+)?$/.test(text)) return false;
      return Number(text) <= CLINIC_MONEY_MAX;
    })
    .withMessage(msg('validation.invalid_value', field))
    .customSanitizer((value) => (value === null ? null : Number(String(value).trim())));
};

/**
 * 022: a money amount in a body — a number or numeric string with at most 2 decimals, `0 ≤ x ≤ max` (cents math later).
 * 045: platform (SaaS) money only — SAR, two decimals; a clinic amount uses `clinicMoney`.
 */
export const moneyBody = (field: string, optional = true, max = 9999999999.99): ValidationChain => {
  const chain = body(field);
  return (optional ? chain.optional({ values: 'null' }) : chain)
    .custom((value) => /^\d{1,10}(\.\d{1,2})?$/.test(String(value).trim()) && Number(value) <= max)
    .withMessage(msg('validation.invalid_value', field))
    .customSanitizer((value) => Number(String(value).trim()));
};
