/**
 * Client mirror of `server/src/shared/segment-filters.ts`, line by line (the server is the source of truth).
 * 024 research R2 (MVP v1.19 §14 *Segmentation Amendment*, *Supported Filter Fields*, rules 7–8): the segment filter
 * catalogue — the 17 fields, the operators each takes and the shape of their values — and `validateFilter`, which refuses
 * a filter naming the condition (its index) and the reason, or returns it normalised (strings trimmed, `in` lists
 * deduplicated, `logic` upper-case). The builder validates before it asks for a preview, so an invalid row shows its
 * error and sends nothing. Both are tested against `tests/fixtures/segment-filters-reference.json` (the client keeps an
 * identical copy in `src/test/fixtures/`).
 *
 * Decisions (spec.md *Decisions made during implementation*, I3): `logic` is case-insensitive and defaults to `AND`;
 * a missing `conditions` list is empty (0 conditions = every active patient); numbers must be JSON numbers (a numeric
 * string is refused); field and operator names are exact; enum values are exact after trimming; a filter-level error
 * has `index: null` (`filterErrorField` maps every error to its request field).
 */
import { isCountryCode } from '../../utils/countries';

/** The v1.19 *Supported Filter Fields*, in the table's order. */
export const SEGMENT_FIELD_NAMES = [
  'gender',
  'age',
  'birth_month',
  'city',
  'country',
  'nationality',
  'preferred_language',
  'branch_id',
  'tags',
  'referral_source',
  'registration_date',
  'last_visit_date',
  'total_visits',
  'outstanding_balance',
  'marketing_opt_in',
  'has_upcoming_appointment',
  'has_open_treatment_plan',
] as const;
export type SegmentField = (typeof SEGMENT_FIELD_NAMES)[number];

export const SEGMENT_OPERATORS = [
  'eq',
  'in',
  'gt',
  'lt',
  'gte',
  'lte',
  'between',
  'contains',
  'not_contains',
  'is_null',
  'more_than_days_ago',
  'within_days',
] as const;
export type SegmentOperator = (typeof SEGMENT_OPERATORS)[number];

export const SEGMENT_LOGICS = ['AND', 'OR'] as const;
export type SegmentLogic = (typeof SEGMENT_LOGICS)[number];

/**
 * How a field's values are checked: `enum` (one of `values`), `int` (whole number `min`–`max`), `money` (amount `min`–`max`,
 * 2 decimals), `text` (1–100 characters, case and surrounding spaces ignored by the evaluation), `iso2` (ISO 3166-1
 * alpha-2 code), `uuid`, `tag` (one tag, 1–100 characters), `date` (`YYYY-MM-DD`, a real calendar day), `bool`.
 */
export type FieldKind = 'enum' | 'int' | 'money' | 'text' | 'iso2' | 'uuid' | 'tag' | 'date' | 'bool';

export interface FieldRule {
  kind: FieldKind;
  operators: readonly SegmentOperator[];
  values?: readonly string[];
  min?: number;
  max?: number;
}

/** §7 `Patient.gender` (Prisma `Gender`). */
export const GENDERS = ['male', 'female', 'other'] as const;
/** §7 `Patient.preferred_language`. */
export const PREFERRED_LANGUAGES = ['ar', 'en'] as const;
/** §7 `Patient.referral_source` (Prisma `ReferralSource`). */
export const REFERRAL_SOURCES = ['walk_in', 'social_media', 'referral', 'insurance', 'advertising', 'other'] as const;

const NUMBER_COMPARISONS: readonly SegmentOperator[] = ['eq', 'gt', 'lt', 'gte', 'lte'];
const EQ_IN: readonly SegmentOperator[] = ['eq', 'in'];
const DATE_OPERATORS: readonly SegmentOperator[] = ['gt', 'lt', 'between', 'more_than_days_ago', 'within_days'];

export const SEGMENT_FIELDS: Readonly<Record<SegmentField, FieldRule>> = {
  gender: { kind: 'enum', operators: ['eq'], values: GENDERS },
  age: { kind: 'int', operators: [...NUMBER_COMPARISONS, 'between'], min: 0, max: 150 },
  birth_month: { kind: 'int', operators: EQ_IN, min: 1, max: 12 },
  city: { kind: 'text', operators: EQ_IN },
  country: { kind: 'text', operators: EQ_IN },
  nationality: { kind: 'iso2', operators: EQ_IN },
  preferred_language: { kind: 'enum', operators: ['eq'], values: PREFERRED_LANGUAGES },
  branch_id: { kind: 'uuid', operators: EQ_IN },
  tags: { kind: 'tag', operators: ['contains', 'not_contains'] },
  referral_source: { kind: 'enum', operators: EQ_IN, values: REFERRAL_SOURCES },
  registration_date: { kind: 'date', operators: DATE_OPERATORS },
  last_visit_date: { kind: 'date', operators: ['gt', 'lt', 'between', 'is_null', 'more_than_days_ago', 'within_days'] },
  total_visits: { kind: 'int', operators: NUMBER_COMPARISONS, min: 0, max: 1_000_000 },
  outstanding_balance: { kind: 'money', operators: NUMBER_COMPARISONS, min: 0, max: 9_999_999_999.99 },
  marketing_opt_in: { kind: 'bool', operators: ['eq'] },
  has_upcoming_appointment: { kind: 'bool', operators: ['eq'] },
  has_open_treatment_plan: { kind: 'bool', operators: ['eq'] },
};

/** At most 20 conditions (0 = every active patient). */
export const MAX_CONDITIONS = 20;
/** An `in` list takes 1–50 values. */
export const MAX_LIST = 50;
/** City, country and tag values: 1–100 characters (after trimming). */
export const TEXT_MAX = 100;
/** `more_than_days_ago` / `within_days`: 1–3 650 days. */
export const DAYS_MIN = 1;
export const DAYS_MAX = 3650;
/** Dates before 1900 are refused (no patient or visit is older; avoids two-digit-year and year-0 quirks). */
export const DATE_MIN_YEAR = 1900;

export type SegmentScalar = string | number | boolean;
export type SegmentValue = SegmentScalar | SegmentScalar[];

export interface SegmentCondition {
  field: SegmentField;
  operator: SegmentOperator;
  value: SegmentValue;
}

export interface SegmentFilter {
  logic: SegmentLogic;
  conditions: SegmentCondition[];
}

export const FILTER_ERROR_KEYS = {
  unknown_field: 'segment.filter.unknown_field',
  operator_not_allowed: 'segment.filter.operator_not_allowed',
  invalid_value: 'segment.filter.invalid_value',
  empty_list: 'segment.filter.empty_list',
  list_too_long: 'segment.filter.list_too_long',
  range_order: 'segment.filter.range_order',
  too_many_conditions: 'segment.filter.too_many_conditions',
  invalid_logic: 'segment.filter.invalid_logic',
} as const;
export type FilterErrorKey = (typeof FILTER_ERROR_KEYS)[keyof typeof FILTER_ERROR_KEYS];

export interface FilterError {
  /** The condition's position in `conditions` (0-based); `null` for the filter as a whole (`logic`, the list, the filter). */
  index: number | null;
  key: FilterErrorKey;
  params?: Record<string, number>;
}

export type FilterResult = { ok: true; filter: SegmentFilter } | { ok: false; errors: FilterError[] };

/** The empty filter: every active patient of the organisation. */
export const EMPTY_FILTER: SegmentFilter = { logic: 'AND', conditions: [] };

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isField = (value: unknown): value is SegmentField =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(SEGMENT_FIELDS, value);

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A real calendar day written `YYYY-MM-DD`, from 1900. */
export const isIsoDate = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  const m = ISO_DATE.exec(value);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (year < DATE_MIN_YEAR) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

/** `-0` → `0` (JSON writes both as `0`; deep equality tells them apart). */
const plain = (n: number) => (n === 0 ? 0 : n);

/**
 * At most `digits` decimals (the clinic currency's — two, or three for KWD / BHD / OMR / JOD: 045, MVP v1.43 §12 rule 36),
 * read from the number's shortest decimal form (`10.5`, `9999999999.99`) — exact at any magnitude, unlike `n * 100`
 * (`1e-7` and, at two digits, `10.005` are refused).
 */
const hasAtMostDecimals = (n: number, digits: number) => new RegExp(digits > 0 ? `^-?\\d+(\\.\\d{1,${digits}})?$` : '^-?\\d+$').test(String(n));

/** A trimmed text of 1–`TEXT_MAX` characters, or `undefined`. */
const textOf = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text.length >= 1 && text.length <= TEXT_MAX ? text : undefined;
};

/** One value of the field's kind, normalised — or `undefined` when it is not valid. */
const scalarOf = (rule: FieldRule, value: unknown, moneyDigits: number): SegmentScalar | undefined => {
  switch (rule.kind) {
    case 'enum': {
      if (typeof value !== 'string') return undefined;
      const v = value.trim();
      return rule.values?.includes(v) ? v : undefined;
    }
    case 'int':
      return typeof value === 'number' && Number.isInteger(value) && value >= (rule.min ?? 0) && value <= (rule.max ?? Number.MAX_SAFE_INTEGER)
        ? plain(value)
        : undefined;
    case 'money':
      return typeof value === 'number' && Number.isFinite(value) && value >= (rule.min ?? 0) && value <= (rule.max ?? Number.MAX_SAFE_INTEGER) && hasAtMostDecimals(value, moneyDigits)
        ? plain(value)
        : undefined;
    case 'text':
    case 'tag':
      return textOf(value);
    case 'iso2': {
      if (typeof value !== 'string') return undefined;
      const code = value.trim().toUpperCase();
      return isCountryCode(code) ? code : undefined;
    }
    case 'uuid': {
      if (typeof value !== 'string') return undefined;
      const id = value.trim().toLowerCase();
      return UUID.test(id) ? id : undefined;
    }
    case 'date': {
      if (typeof value !== 'string') return undefined;
      const day = value.trim();
      return isIsoDate(day) ? day : undefined;
    }
    case 'bool':
      return typeof value === 'boolean' ? value : undefined;
    default:
      return undefined;
  }
};

/** How two `in` values are told apart: city and country ignore case (the evaluation compares them lower-cased). */
const identity = (rule: FieldRule, value: SegmentScalar): string =>
  rule.kind === 'text' ? String(value).toLowerCase() : `${typeof value}:${String(value)}`;

/** Whole numbers compare as numbers, `YYYY-MM-DD` days as text (the same order as the calendar). */
const isAfter = (a: SegmentScalar, b: SegmentScalar): boolean =>
  typeof a === 'number' && typeof b === 'number' ? a > b : String(a) > String(b);

const isDays = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= DAYS_MIN && value <= DAYS_MAX;

/** One condition: its normalised form, or the error naming it. */
const conditionOf = (input: unknown, index: number, moneyDigits: number): { condition: SegmentCondition } | { error: FilterError } => {
  const fail = (key: FilterErrorKey, params?: Record<string, number>) => ({ error: params ? { index, key, params } : { index, key } });
  if (!isPlainObject(input) || !isField(input.field)) return fail(FILTER_ERROR_KEYS.unknown_field);
  const field = input.field;
  const rule = SEGMENT_FIELDS[field];
  const operator = input.operator;
  if (typeof operator !== 'string' || !(rule.operators as readonly string[]).includes(operator)) return fail(FILTER_ERROR_KEYS.operator_not_allowed);
  const op = operator as SegmentOperator;
  const value = input.value;
  const done = (v: SegmentValue) => ({ condition: { field, operator: op, value: v } });

  switch (op) {
    case 'in': {
      if (!Array.isArray(value)) return fail(FILTER_ERROR_KEYS.invalid_value);
      if (value.length === 0) return fail(FILTER_ERROR_KEYS.empty_list);
      if (value.length > MAX_LIST) return fail(FILTER_ERROR_KEYS.list_too_long, { max: MAX_LIST });
      const seen = new Set<string>();
      const list: SegmentScalar[] = [];
      for (const item of value) {
        const v = scalarOf(rule, item, moneyDigits);
        if (v === undefined) return fail(FILTER_ERROR_KEYS.invalid_value);
        const id = identity(rule, v);
        if (!seen.has(id)) {
          seen.add(id);
          list.push(v);
        }
      }
      return done(list);
    }
    case 'between': {
      if (!Array.isArray(value) || value.length !== 2) return fail(FILTER_ERROR_KEYS.invalid_value);
      const from = scalarOf(rule, value[0], moneyDigits);
      const to = scalarOf(rule, value[1], moneyDigits);
      if (from === undefined || to === undefined) return fail(FILTER_ERROR_KEYS.invalid_value);
      if (isAfter(from, to)) return fail(FILTER_ERROR_KEYS.range_order);
      return done([from, to]);
    }
    case 'is_null':
      return typeof value === 'boolean' ? done(value) : fail(FILTER_ERROR_KEYS.invalid_value);
    case 'more_than_days_ago':
    case 'within_days':
      return isDays(value) ? done(value) : fail(FILTER_ERROR_KEYS.invalid_value);
    default: {
      const v = scalarOf(rule, value, moneyDigits);
      return v === undefined ? fail(FILTER_ERROR_KEYS.invalid_value) : done(v);
    }
  }
};

/**
 * Rule 8: checks a filter (`{ logic, conditions }`) and returns it normalised, or every error found — the logic's, then
 * one per invalid condition (the first problem of each), in order. More than `MAX_CONDITIONS` conditions is reported on
 * its own (the conditions are not checked one by one). Keys other than `logic` and `conditions` (and other than
 * `field`, `operator`, `value` in a condition) are dropped.
 */
export const validateFilter = (input: unknown, { moneyDigits = 2 }: { moneyDigits?: number } = {}): FilterResult => {
  if (!isPlainObject(input)) return { ok: false, errors: [{ index: null, key: FILTER_ERROR_KEYS.invalid_value }] };
  const errors: FilterError[] = [];

  let logic: SegmentLogic = 'AND';
  if (input.logic !== undefined && input.logic !== null) {
    const upper = typeof input.logic === 'string' ? input.logic.trim().toUpperCase() : '';
    if ((SEGMENT_LOGICS as readonly string[]).includes(upper)) logic = upper as SegmentLogic;
    else errors.push({ index: null, key: FILTER_ERROR_KEYS.invalid_logic });
  }

  const raw = input.conditions === undefined || input.conditions === null ? [] : input.conditions;
  const conditions: SegmentCondition[] = [];
  if (!Array.isArray(raw)) {
    errors.push({ index: null, key: FILTER_ERROR_KEYS.invalid_value });
  } else if (raw.length > MAX_CONDITIONS) {
    errors.push({ index: null, key: FILTER_ERROR_KEYS.too_many_conditions, params: { max: MAX_CONDITIONS } });
  } else {
    raw.forEach((item, index) => {
      const result = conditionOf(item, index, moneyDigits);
      if ('error' in result) errors.push(result.error);
      else conditions.push(result.condition);
    });
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, filter: { logic, conditions } };
};

/**
 * The request field an error belongs to (contracts/endpoints.md *Filter*): `filters.conditions[<i>]` for a condition,
 * `filters.logic`, `filters.conditions` for the count, `filters` for a filter or a list that is not one.
 */
export const filterErrorField = (error: FilterError): string => {
  if (error.index !== null) return `filters.conditions[${error.index}]`;
  if (error.key === FILTER_ERROR_KEYS.invalid_logic) return 'filters.logic';
  if (error.key === FILTER_ERROR_KEYS.too_many_conditions) return 'filters.conditions';
  return 'filters';
};

// ---------------------------------------------------------------------------------------------------------------
// Client only: the text of an error (`segment.filter.<reason>` → `segments.errors.<reason>`, the same params).
// ---------------------------------------------------------------------------------------------------------------

export const filterErrorLabelKey = (error: FilterError): string => `segments.errors.${error.key.slice('segment.filter.'.length)}`;
