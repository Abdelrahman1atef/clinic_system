import { addDays, localToday } from '../../utils/date';
import { SEGMENT_FIELDS, SEGMENT_FIELD_NAMES, type SegmentField, type SegmentOperator } from './filters';

/**
 * 024 contracts/ui.md `ConditionRow` — the builder's draft conditions: the field groups of the field picker, the unit
 * a number is entered in, and the value a condition starts with when its field or comparison changes (valid wherever a
 * sensible default exists, empty where only the user can say — a city, a tag, a list).
 */

/** A condition being edited: the value may be incomplete (`''`, an empty list) until `validateFilter` accepts it. */
export interface DraftCondition {
  field: SegmentField;
  operator: SegmentOperator;
  value: unknown;
}

export const FIELD_GROUP_NAMES = ['patient', 'visits', 'money', 'marketing'] as const;
export type FieldGroup = (typeof FIELD_GROUP_NAMES)[number];

export const FIELD_GROUPS: Readonly<Record<FieldGroup, readonly SegmentField[]>> = {
  patient: ['gender', 'age', 'birth_month', 'city', 'country', 'nationality', 'preferred_language', 'branch_id', 'tags', 'referral_source', 'registration_date'],
  visits: ['last_visit_date', 'total_visits', 'has_upcoming_appointment', 'has_open_treatment_plan'],
  money: ['outstanding_balance'],
  marketing: ['marketing_opt_in'],
};

export type Unit = 'years' | 'days' | 'visits' | null;

/** The unit a number of the condition is entered in. */
export const unitOf = (field: SegmentField, operator: SegmentOperator): Unit => {
  if (operator === 'more_than_days_ago' || operator === 'within_days') return 'days';
  if (field === 'age') return 'years';
  if (field === 'total_visits') return 'visits';
  return null;
};

const DEFAULT_DAYS: Partial<Record<SegmentOperator, number>> = { more_than_days_ago: 180, within_days: 30 };

/** The value a condition starts with for this field and comparison (`today` = the clinic's date). */
export const defaultValue = (field: SegmentField, operator: SegmentOperator, today: string = localToday()): unknown => {
  const rule = SEGMENT_FIELDS[field];
  if (operator === 'in') return [];
  if (operator === 'more_than_days_ago' || operator === 'within_days') return DEFAULT_DAYS[operator];
  if (operator === 'is_null') return true;
  switch (rule.kind) {
    case 'enum':
      return rule.values?.[0] ?? '';
    case 'bool':
      return true;
    case 'date':
      return operator === 'between' ? [addDays(today, -30), today] : today;
    case 'int':
      if (field === 'birth_month') return Number(today.slice(5, 7));
      if (operator === 'between') return field === 'age' ? [18, 65] : [0, 1];
      return field === 'age' ? 30 : 1;
    case 'money':
      return operator === 'between' ? [0, 100] : 0;
    default:
      return '';
  }
};

/** A new condition: the first field of the catalogue with its first comparison. */
export const newCondition = (today: string = localToday()): DraftCondition => {
  const field = SEGMENT_FIELD_NAMES[0];
  const operator = SEGMENT_FIELDS[field].operators[0];
  return { field, operator, value: defaultValue(field, operator, today) };
};

/** Another field: its first comparison and that comparison's starting value. */
export const withField = (field: SegmentField, today: string = localToday()): DraftCondition => {
  const operator = SEGMENT_FIELDS[field].operators[0];
  return { field, operator, value: defaultValue(field, operator, today) };
};

/**
 * Another comparison of the same field: the value is kept when its shape still fits (one value ↔ one value), turned into
 * a list (`eq` → `in`) or back, and otherwise starts again.
 */
export const withOperator = (condition: DraftCondition, operator: SegmentOperator, today: string = localToday()): DraftCondition => {
  const { field, value } = condition;
  const single = (op: SegmentOperator) => !['in', 'between', 'is_null', 'more_than_days_ago', 'within_days'].includes(op);
  if (single(condition.operator) && single(operator)) return { field, operator, value };
  if (operator === 'in' && single(condition.operator)) return { field, operator, value: value === '' || value === undefined ? [] : [value] };
  if (condition.operator === 'in' && single(operator) && Array.isArray(value) && value.length > 0) return { field, operator, value: value[0] };
  return { field, operator, value: defaultValue(field, operator, today) };
};
