import { countryName } from '../../utils/countries';
import { SEGMENT_FIELDS, type SegmentCondition, type SegmentFilter, type SegmentScalar } from './filters';

/**
 * 024 contracts/ui.md `describe.ts`: a condition in words in the interface language — "Last visit more than 180 days
 * ago", "Tags includes VIP", "Branch is one of Main, North" — and a whole filter joined by *and* / *or*. Used by the
 * segment list, the builder and (later) the campaign page. Values are shown as people know them: enum labels, month
 * names, country and branch names, units for years / visits / days.
 */

export type Translate = (key: string, options?: Record<string, unknown>) => string;

export interface DescribeLookups {
  /** The organisation's branches (`GET /segments/options`), for branch conditions. */
  branches?: readonly { id: string; name: string; name_ar: string | null }[];
  /** 045 (MVP v1.43 §12 rule 36): the clinic currency's digits for a money value (two when absent). */
  moneyDigits?: number;
}

const isArabic = (language: string) => language.startsWith('ar');

/** A month's name (1–12) in the interface language. */
export const monthName = (month: number, language: string): string =>
  new Intl.DateTimeFormat(isArabic(language) ? 'ar-SA-u-ca-gregory' : 'en-GB', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, month - 1, 1)));

/** One value of a condition as the interface shows it. */
export const valueLabel = (field: SegmentCondition['field'], value: SegmentScalar, t: Translate, language: string, lookups: DescribeLookups = {}): string => {
  switch (field) {
    case 'gender':
      return t(`segments.values.gender.${String(value)}`);
    case 'preferred_language':
      return t(`segments.values.language.${String(value)}`);
    case 'referral_source':
      return t(`segments.values.referral_source.${String(value)}`);
    case 'birth_month':
      return monthName(Number(value), language);
    case 'nationality':
      return countryName(String(value), isArabic(language));
    case 'branch_id': {
      const branch = lookups.branches?.find((b) => b.id === value);
      if (!branch) return t('segments.describe.unknown_branch');
      return isArabic(language) && branch.name_ar ? branch.name_ar : branch.name;
    }
    case 'outstanding_balance':
      return Number(value).toFixed(lookups.moneyDigits ?? 2);
    case 'marketing_opt_in':
    case 'has_upcoming_appointment':
    case 'has_open_treatment_plan':
      return t(value === true ? 'segments.values.yes' : 'segments.values.no');
    default:
      return String(value);
  }
};

/** A number with its unit where the field has one ("30 years", "3 visits"). */
const withUnit = (field: SegmentCondition['field'], value: SegmentScalar, t: Translate, language: string, lookups: DescribeLookups): string => {
  if (field === 'age') return t('segments.describe.years', { count: Number(value) });
  if (field === 'total_visits') return t('segments.describe.visits', { count: Number(value) });
  return valueLabel(field, value, t, language, lookups);
};

const listOf = (values: readonly SegmentScalar[], field: SegmentCondition['field'], t: Translate, language: string, lookups: DescribeLookups) =>
  values.map((v) => valueLabel(field, v, t, language, lookups)).join(`${t('segments.describe.list_separator')} `);

/** One condition in words. */
export const describeCondition = (condition: SegmentCondition, t: Translate, language: string, lookups: DescribeLookups = {}): string => {
  const { field, operator, value } = condition;
  const fieldLabel = t(`segments.fields.${field}`);
  const kind = SEGMENT_FIELDS[field]?.kind;
  const interpolation = { interpolation: { escapeValue: false } };
  switch (operator) {
    case 'in':
      return t('segments.describe.one_of', { field: fieldLabel, values: listOf(Array.isArray(value) ? value : [value], field, t, language, lookups), ...interpolation });
    case 'between': {
      const [from, to] = Array.isArray(value) ? value : [value, value];
      const unit = field === 'age' ? 'segments.describe.between_years' : 'segments.describe.between';
      return t(unit, { field: fieldLabel, from: valueLabel(field, from, t, language), to: valueLabel(field, to, t, language), ...interpolation });
    }
    case 'more_than_days_ago':
    case 'within_days':
      return t(`segments.describe.${operator}`, { field: fieldLabel, count: Number(value), ...interpolation });
    case 'is_null':
      return t(value === true ? 'segments.describe.is_empty' : 'segments.describe.is_not_empty', { field: fieldLabel, ...interpolation });
    default: {
      if (kind === 'bool') return t('segments.describe.yes_no', { field: fieldLabel, value: valueLabel(field, value as SegmentScalar, t, language), ...interpolation });
      const operatorLabel = kind === 'date' && (operator === 'gt' || operator === 'lt') ? t(`segments.date_operators.${operator}`) : t(`segments.operators.${operator}`);
      return t('segments.describe.condition', {
        field: fieldLabel,
        operator: operatorLabel,
        value: withUnit(field, value as SegmentScalar, t, language, lookups),
        ...interpolation,
      });
    }
  }
};

/** The whole filter: its conditions joined by *and* / *or*; no condition = every active patient. */
export const describeFilter = (filter: SegmentFilter, t: Translate, language: string, lookups: DescribeLookups = {}): string => {
  if (!filter.conditions.length) return t('segments.no_conditions');
  const joiner = ` ${t(filter.logic === 'OR' ? 'segments.describe.or' : 'segments.describe.and')} `;
  return filter.conditions.map((c) => describeCondition(c, t, language, lookups)).join(joiner);
};
