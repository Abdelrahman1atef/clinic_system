/**
 * 025 contracts/ui.md (*ReportTotals*, FR-038): rates and changes in the reader's language — percentages with one
 * decimal and the language's digits (Arabic-Indic in Arabic, as `formatMoney`), "—" for a rate with nothing to divide.
 */

const localeOf = (language: string) => (language === 'ar' ? 'ar-SA-u-nu-arab' : 'en-GB');

/** A 0–1 rate as a percentage (`0.1` → *10%*, `0.0714` → *7.1%*); `null` → *—*. */
export const formatPercent = (rate: number | null | undefined, language: string): string => {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return '—';
  return new Intl.NumberFormat(localeOf(language), { style: 'percent', maximumFractionDigits: 1 }).format(rate);
};

/** A plain number in the reader's digits, at most one decimal (percentage points, counts). */
export const formatNumber = (value: number, language: string, maximumFractionDigits = 1): string =>
  new Intl.NumberFormat(localeOf(language), { maximumFractionDigits }).format(value);

export type DeltaDirection = 'up' | 'down' | 'flat';

export interface Delta {
  direction: DeltaDirection;
  /**
   * The size of the change, already formatted: a percentage of the previous value (*12%*), or — for rates — the
   * difference in percentage points (*2.5*). `null` when the previous value was zero (no percentage of nothing).
   */
  amount: string | null;
  unit: 'percent' | 'points';
}

/**
 * The change of a headline figure against the comparison period (D8): the relative change for money and counts, the
 * difference in percentage points for rates (`points`). `null` when either side is missing (no comparison).
 */
export const formatDelta = (
  current: number | null | undefined,
  previous: number | null | undefined,
  language: string,
  options: { points?: boolean } = {}
): Delta | null => {
  if (current === null || current === undefined || previous === null || previous === undefined) return null;
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
  const diff = current - previous;
  const direction: DeltaDirection = Math.abs(diff) < 1e-9 ? 'flat' : diff > 0 ? 'up' : 'down';
  if (options.points) {
    return { direction, amount: formatNumber(Math.round(Math.abs(diff) * 1000) / 10, language), unit: 'points' };
  }
  if (previous === 0) return { direction, amount: direction === 'flat' ? formatPercent(0, language) : null, unit: 'percent' };
  return { direction, amount: formatPercent(Math.abs(diff / previous), language), unit: 'percent' };
};

const dayOf = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/**
 * A report row's period, short (US2 rows, chart labels): a day *3 Sept*, a week *6–12 Sept* (its dates clipped to the
 * report's period), a month *Sept 2026* — in the reader's language and digits.
 */
export const bucketLabel = (bucket: { period: string; from: string; to: string }, groupBy: 'day' | 'week' | 'month', language: string): string => {
  const locale = language === 'ar' ? 'ar-SA-u-ca-gregory-nu-arab' : 'en-GB';
  if (groupBy === 'month') return new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(dayOf(bucket.period));
  const format = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  if (groupBy === 'day' || bucket.from === bucket.to) return format.format(dayOf(bucket.from));
  return format.formatRange(dayOf(bucket.from), dayOf(bucket.to));
};

const pad = (n: number) => String(n).padStart(2, '0');

/** `HH:mm` of an instant on the device clock (the clinic's wall clock, as `localToday`) — *As of 10:42*. */
export const clockTime = (iso: string): string => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? '' : `${pad(at.getHours())}:${pad(at.getMinutes())}`;
};
