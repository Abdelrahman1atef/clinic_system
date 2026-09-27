/**
 * Calendar-date helpers on plain `YYYY-MM-DD` strings (013 research R7).
 *
 * `new Date().toISOString().slice(0, 10)` is the UTC date: at UTC+3 it still says "yesterday" between
 * midnight and 03:00. The device clock is the clinic's wall clock, so "today" is read from local getters.
 */

const pad = (n: number) => String(n).padStart(2, '0');

/** Today's local calendar date (YYYY-MM-DD) on the device clock. */
export const localToday = (now: Date = new Date()): string =>
  `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

/** Whole-day arithmetic on a YYYY-MM-DD string (UTC maths, so no DST drift). */
export const addDays = (date: string, days: number): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
