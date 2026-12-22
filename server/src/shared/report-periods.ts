/**
 * 025 (MVP v1.20 §15 *Reporting Amendment* rule 4, definitions; research R6) — the period rules of the reports as pure
 * functions on `YYYY-MM-DD` strings (the organisation's calendar days): default grouping, validation, buckets (weeks
 * from the clinic's first day of the week — `Organization.week_starts_on`, Saturday by default — and calendar months),
 * the comparison period, rates, age buckets and *settled* appointments.
 *
 * Mirrored line by line in `client/src/components/reports/periods.ts`; both are tested against
 * `tests/fixtures/report-periods-reference.json` (copied to `client/src/test/fixtures/`).
 */
import { addDays, daysBetween, startOfWeek } from './time';

export const GROUP_BY = ['day', 'week', 'month'] as const;
export type GroupBy = (typeof GROUP_BY)[number];

export const AGE_BUCKETS = ['not_due', 'd1_30', 'd31_60', 'd61_90', 'over_90'] as const;
export type AgeBucket = (typeof AGE_BUCKETS)[number];

/** Longest period a report accepts, in days (both ends counted). */
export const MAX_PERIOD_DAYS = 366;
/** Longest period that may be grouped by day. */
export const MAX_DAY_GROUPING_DAYS = 92;
/** Longest period grouped by day by default; longer ones by week up to {@link DEFAULT_WEEK_GROUPING_DAYS}. */
export const DEFAULT_DAY_GROUPING_DAYS = 31;
export const DEFAULT_WEEK_GROUPING_DAYS = 92;

export interface PeriodError {
  field: 'to' | 'group_by';
  key: string;
}

export interface Range {
  from: string;
  to: string;
}

export interface Bucket extends Range {
  /** The bucket's own start (the clinic's first day of the week for weeks, the 1st for months) — may be before the period's `from`. */
  period: string;
}

/** Number of days in a period, both ends counted (1 for a single day). */
export const periodLength = (from: string, to: string): number => daysBetween(from, to) + 1;

/** Rule 4: up to 31 days by day, up to 92 by week, longer by month. */
export const defaultGrouping = (from: string, to: string): GroupBy => {
  const length = periodLength(from, to);
  if (length <= DEFAULT_DAY_GROUPING_DAYS) return 'day';
  if (length <= DEFAULT_WEEK_GROUPING_DAYS) return 'week';
  return 'month';
};

/** Rule 13: `from` ≤ `to`, at most 366 days, day grouping at most 92 days — each refusal names its field. */
export const validatePeriod = (from: string, to: string, groupBy?: GroupBy | null): PeriodError[] => {
  if (from > to) return [{ field: 'to', key: 'reports.invalid_range' }];
  const errors: PeriodError[] = [];
  const length = periodLength(from, to);
  if (length > MAX_PERIOD_DAYS) errors.push({ field: 'to', key: 'reports.range_too_long' });
  if (groupBy === 'day' && length > MAX_DAY_GROUPING_DAYS) {
    errors.push({ field: 'group_by', key: 'reports.day_grouping_too_long' });
  }
  return errors;
};

const firstOfMonth = (day: string): string => `${day.slice(0, 7)}-01`;

/** The last day of the month `day` is in. */
export const endOfMonth = (day: string): string => {
  const [y, m] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${day.slice(0, 7)}-${String(last).padStart(2, '0')}`;
};

/** The start of the bucket a day falls in: the day, the first day of its week (`weekStartsOn`), or the 1st of its month. */
export const bucketOf = (day: string, groupBy: GroupBy, weekStartsOn: number): string => {
  if (groupBy === 'week') return startOfWeek(day, weekStartsOn);
  if (groupBy === 'month') return firstOfMonth(day);
  return day;
};

const bucketEnd = (start: string, groupBy: GroupBy): string => {
  if (groupBy === 'week') return addDays(start, 6);
  if (groupBy === 'month') return endOfMonth(start);
  return start;
};

/** Every bucket of the period, in order, each with its `from` / `to` clipped to the period (empty buckets included). */
export const buckets = (from: string, to: string, groupBy: GroupBy, weekStartsOn: number): Bucket[] => {
  const list: Bucket[] = [];
  let start = bucketOf(from, groupBy, weekStartsOn);
  while (start <= to) {
    // Audit 2026-10-19 (A10-01): never more buckets than days in the longest period — a walk that does not advance
    // (a date past year 9999 formats as `+010000-…`) fails loudly instead of freezing the process for every clinic.
    if (list.length > MAX_PERIOD_DAYS + 7) throw new Error('report period buckets did not advance');
    const end = bucketEnd(start, groupBy);
    list.push({ period: start, from: start < from ? from : start, to: end > to ? to : end });
    start = addDays(end, 1);
  }
  return list;
};

/** The same calendar date a year earlier (29 February → 28 February). */
const yearEarlier = (day: string): string => {
  const [y, m, d] = day.split('-').map(Number);
  const year = String(y - 1).padStart(4, '0');
  const month = String(m).padStart(2, '0');
  const lastDay = Number(endOfMonth(`${year}-${month}-01`).slice(8));
  return `${year}-${month}-${String(Math.min(d, lastDay)).padStart(2, '0')}`;
};

/**
 * Rule 4's comparison period: a whole month → the previous whole month; month-to-date (from the 1st, same month) → the
 * previous month's day 1 … min(day, its length); from 1 January in the same year (year-to-date or a whole year) → the
 * same dates a year earlier (29 February → 28); any other range → the equally long range ending the day before `from`.
 */
export const comparisonPeriod = (from: string, to: string): Range => {
  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  if (from.slice(8) === '01' && sameMonth) {
    const previousFirst = firstOfMonth(addDays(from, -1));
    const previousLast = endOfMonth(previousFirst);
    if (to === endOfMonth(from)) return { from: previousFirst, to: previousLast };
    const day = `${previousFirst.slice(0, 8)}${to.slice(8)}`;
    return { from: previousFirst, to: day > previousLast ? previousLast : day };
  }
  if (from.slice(5) === '01-01' && from.slice(0, 4) === to.slice(0, 4)) {
    return { from: yearEarlier(from), to: yearEarlier(to) };
  }
  const length = periodLength(from, to);
  return { from: addDays(from, -length), to: addDays(from, -1) };
};

/** `part ÷ whole` rounded to 4 decimals; `null` when there is nothing to divide by (whole ≤ 0 — rule *Collection ratio*). */
export const rate = (part: number, whole: number): number | null => {
  if (!(whole > 0)) return null;
  return Math.round((part * 10_000) / whole) / 10_000;
};

/** Days past `dueDate` at `today`: ≤ 0 not yet due, 1–30, 31–60, 61–90, over 90. */
export const ageBucket = (dueDate: string, today: string): AgeBucket => {
  const days = daysBetween(dueDate, today);
  if (days <= 0) return 'not_due';
  if (days <= 30) return 'd1_30';
  if (days <= 60) return 'd31_60';
  if (days <= 90) return 'd61_90';
  return 'over_90';
};

const CLOSED_STATUSES: readonly string[] = ['completed', 'cancelled', 'no_show'];

/**
 * Definition *Settled appointment*: dated before today, or dated today and already completed, cancelled or marked
 * no-show. Reschedule moves are left out by the caller before this check.
 */
export const isSettled = (date: string, status: string, today: string): boolean =>
  date < today || (date === today && CLOSED_STATUSES.includes(status));
