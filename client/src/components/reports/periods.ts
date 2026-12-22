/**
 * 025 research R6 (MVP v1.20 §15 *Reporting Amendment* rule 4): the period rules of the reports — a line-by-line mirror
 * of `server/src/shared/report-periods.ts`, tested against the same fixture (`test/fixtures/report-periods-reference.json`)
 * — plus the client-only presets (*Today*, *This week*, *This month*, *Last month*, *This year*) and the period label.
 * Dates are `YYYY-MM-DD` calendar days of the clinic.
 */
import { addDays } from '../../utils/date';

export const GROUP_BY = ['day', 'week', 'month'] as const;
export type GroupBy = (typeof GROUP_BY)[number];

export const AGE_BUCKETS = ['not_due', 'd1_30', 'd31_60', 'd61_90', 'over_90'] as const;
export type AgeBucket = (typeof AGE_BUCKETS)[number];

export const MAX_PERIOD_DAYS = 366;
export const MAX_DAY_GROUPING_DAYS = 92;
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
  period: string;
}

const parse = (value: string): Date => new Date(`${value}T00:00:00.000Z`);

/** Whole days from one date to another (negative when `to` is earlier). */
export const daysBetween = (from: string, to: string): number => Math.round((parse(to).getTime() - parse(from).getTime()) / 86_400_000);

/**
 * The day that starts the week containing `value`, for a clinic whose week starts on `weekStartsOn` (0 Sunday … 6
 * Saturday — the organisation's `week_starts_on`). Required, exactly as `server/src/shared/time.ts` has it: a default
 * here would let a new call site quietly get Saturday's week while the calendar shows the clinic's, which is the bug this
 * change exists to remove. The one place that falls back is `useWeekStartsOn`, and it says so.
 */
export const startOfWeek = (value: string, weekStartsOn: number): string =>
  addDays(value, -((parse(value).getUTCDay() - weekStartsOn + 7) % 7));

/** Number of days in a period, both ends counted. */
export const periodLength = (from: string, to: string): number => daysBetween(from, to) + 1;

export const defaultGrouping = (from: string, to: string): GroupBy => {
  const length = periodLength(from, to);
  if (length <= DEFAULT_DAY_GROUPING_DAYS) return 'day';
  if (length <= DEFAULT_WEEK_GROUPING_DAYS) return 'week';
  return 'month';
};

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

export const endOfMonth = (day: string): string => {
  const [y, m] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${day.slice(0, 7)}-${String(last).padStart(2, '0')}`;
};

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

export const buckets = (from: string, to: string, groupBy: GroupBy, weekStartsOn: number): Bucket[] => {
  const list: Bucket[] = [];
  let start = bucketOf(from, groupBy, weekStartsOn);
  while (start <= to) {
    // Audit 2026-10-19 (A10-01, mirror of the server): a walk that does not advance fails instead of looping forever.
    if (list.length > MAX_PERIOD_DAYS + 7) throw new Error('report period buckets did not advance');
    const end = bucketEnd(start, groupBy);
    list.push({ period: start, from: start < from ? from : start, to: end > to ? to : end });
    start = addDays(end, 1);
  }
  return list;
};

const yearEarlier = (day: string): string => {
  const [y, m, d] = day.split('-').map(Number);
  const year = String(y - 1).padStart(4, '0');
  const month = String(m).padStart(2, '0');
  const lastDay = Number(endOfMonth(`${year}-${month}-01`).slice(8));
  return `${year}-${month}-${String(Math.min(d, lastDay)).padStart(2, '0')}`;
};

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

export const rate = (part: number, whole: number): number | null => {
  if (!(whole > 0)) return null;
  return Math.round((part * 10_000) / whole) / 10_000;
};

export const ageBucket = (dueDate: string, today: string): AgeBucket => {
  const days = daysBetween(dueDate, today);
  if (days <= 0) return 'not_due';
  if (days <= 30) return 'd1_30';
  if (days <= 60) return 'd31_60';
  if (days <= 90) return 'd61_90';
  return 'over_90';
};

const CLOSED_STATUSES: readonly string[] = ['completed', 'cancelled', 'no_show'];

export const isSettled = (date: string, status: string, today: string): boolean =>
  date < today || (date === today && CLOSED_STATUSES.includes(status));

// ── Client only ───────────────────────────────────────────────────────────────────────────────────────────────────

/** The filter bar's presets (contracts/ui.md *ReportFilters*); *Custom* is the seventh choice, with its own dates. */
export const PERIOD_PRESETS = ['today', 'this_week', 'this_month', 'last_month', 'this_year'] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];
export type PeriodChoice = PeriodPreset | 'custom';
export const PERIOD_CHOICES: readonly PeriodChoice[] = [...PERIOD_PRESETS, 'custom'];
export const DEFAULT_PRESET: PeriodPreset = 'this_month';

export const isPeriodPreset = (value: unknown): value is PeriodPreset =>
  typeof value === 'string' && (PERIOD_PRESETS as readonly string[]).includes(value);

/** The dates of a preset on `today` (the clinic's day): this week runs from the clinic's first day of the week, last month is the whole month. */
export const presetRange = (preset: PeriodPreset, today: string, weekStartsOn: number): Range => {
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'this_week':
      return { from: startOfWeek(today, weekStartsOn), to: today };
    case 'last_month': {
      const from = firstOfMonth(addDays(firstOfMonth(today), -1));
      return { from, to: endOfMonth(from) };
    }
    case 'this_year':
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case 'this_month':
    default:
      return { from: firstOfMonth(today), to: today };
  }
};

const dateFormat = (language: string) =>
  new Intl.DateTimeFormat(language === 'ar' ? 'ar-SA-u-ca-gregory-nu-arab' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** A period in the reader's language: *1–8 Sept 2026* / *١–٨ سبتمبر ٢٠٢٦*; one day reads as that day. */
export const periodLabel = (from: string, to: string, language: string): string => {
  const format = dateFormat(language);
  if (from === to) return format.format(parse(from));
  return format.formatRange(parse(from), parse(to));
};
