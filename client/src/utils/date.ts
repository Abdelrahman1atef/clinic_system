/**
 * Calendar-date helpers on plain `YYYY-MM-DD` strings (013 research R7).
 *
 * `new Date().toISOString().slice(0, 10)` is the UTC date: at UTC+3 it still says "yesterday" between
 * midnight and 03:00. The device clock is the clinic's wall clock, so "today" is read from local getters.
 */
import { dateLocale } from '@clinic/ui/date-locale';

/** Audit 2026-10-19 (A13-03): the locale of every date and time on screen — Gregorian in Arabic (kit `date-locale`). */
export { dateLocale };

const pad = (n: number) => String(n).padStart(2, '0');

/** The days of the week as `getUTCDay` numbers, in calendar order (0 Sunday … 6 Saturday). */
export const WEEK_DAYS = [0, 1, 2, 3, 4, 5, 6] as const;

/**
 * Owner decision 2026-12-22: a clinic's week starts on Saturday unless the clinic says otherwise — the default of
 * `Organization.week_starts_on`, and what the reports read until the clinic's settings arrive.
 */
export const DEFAULT_WEEK_STARTS_ON = 6;

/**
 * Audit F-014: a plain `YYYY-MM-DD` day written the way every other date on screen is (23/10/2026 in English, the Gregorian numerals in Arabic) - never the
 * raw ISO text. The day is read as a calendar day, not an instant, so no time zone moves it.
 */
export const formatDay = (day: string, language: string): string => {
  const parsed = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return day;
  return parsed.toLocaleDateString(dateLocale(language), { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' });
};

/**
 * 062 FR-004: a plain `YYYY-MM-DD` day as a long localised date ("5 November 2026" / "٥ نوفمبر ٢٠٢٦"), read as a calendar day so no time zone moves it. Documents print
 * this; the numeric form (`formatDay`) stays for dense screens.
 */
export const formatLongDay = (day: string | null | undefined, language: string): string => {
  if (!day) return '';
  const parsed = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return day;
  return parsed.toLocaleDateString(dateLocale(language), { timeZone: 'UTC', dateStyle: 'long' });
};

/** An instant as a long localised date in the device's zone (the day the reader's clock shows). */
export const formatLongInstant = (iso: string, language: string): string => {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleDateString(dateLocale(language), { dateStyle: 'long' });
};

/** A day (`YYYY-MM-DD`) or an instant, whichever the value is, as a long localised date. */
export const formatLongAny = (value: string | null | undefined, language: string): string => (!value ? '' : value.length === 10 ? formatLongDay(value, language) : formatLongInstant(value, language));

/** Today's local calendar date (YYYY-MM-DD) on the device clock. */
export const localToday = (now: Date = new Date()): string =>
  `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

/** Whole-day arithmetic on a YYYY-MM-DD string (UTC maths, so no DST drift). */
export const addDays = (date: string, days: number): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Calendar-month arithmetic (014 R12): the day is clamped to the target month's last day (31 Jan + 1 → 28/29 Feb). */
export const addMonths = (date: string, months: number): string => {
  const [y, m, d] = date.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
};

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * 023 contracts/ui.md *AlertsBell* ("time ago"): how long ago an instant was, in the reader's language — *now* under a
 * minute, then minutes, hours and days; from a week on, the date itself.
 */
export const timeAgo = (iso: string, language: string, now: number = Date.now()): string => {
  const locale = dateLocale(language);
  const seconds = Math.round((Date.parse(iso) - now) / 1000);
  const abs = Math.abs(seconds);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (abs < MINUTE) return rtf.format(0, 'second');
  if (abs < HOUR) return rtf.format(Math.round(seconds / MINUTE), 'minute');
  if (abs < DAY) return rtf.format(Math.round(seconds / HOUR), 'hour');
  if (abs < 7 * DAY) return rtf.format(Math.round(seconds / DAY), 'day');
  return new Date(iso).toLocaleDateString(locale, { dateStyle: 'medium' });
};

export interface AgeParts { years: number; months: number; days: number }

/**
 * Full age on `today` (both YYYY-MM-DD): completed years, then months, then days. The day borrow uses the length of
 * the month before `today`'s month, so 31 Jan → 1 Mar reads 1 month 1 day (or 0 months 29 days in a leap year).
 */
export const ageParts = (birth: string, today: string = localToday()): AgeParts | null => {
  const [by, bm, bd] = birth.slice(0, 10).split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  if (!by || !bm || !bd || by > ty || (by === ty && (bm > tm || (bm === tm && bd > td)))) return null;
  let years = ty - by;
  let months = tm - bm;
  let days = td - bd;
  if (days < 0) {
    months -= 1;
    const previousMonthLength = new Date(Date.UTC(ty, tm - 1, 0)).getUTCDate();
    // A birth day past the end of the previous month counts from that month's last day (31 Jan → 1 Mar = 1 month 1 day).
    days = td + previousMonthLength - Math.min(bd, previousMonthLength);
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  return { years, months, days };
};
