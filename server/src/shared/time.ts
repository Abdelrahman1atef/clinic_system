/** Minute arithmetic on "HH:mm" strings and calendar-date helpers shared by scheduling modules (spec §5, §6, §8). */

export interface Interval {
  /** minutes since midnight, inclusive */
  start: number;
  /** minutes since midnight, exclusive */
  end: number;
}

export const toMinutes = (time: string): number => {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
};

export const fromMinutes = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

export const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;

/** Removes `blocker` from every interval in `free` (splitting when it sits in the middle). */
export const subtract = (free: Interval[], blocker: Interval): Interval[] =>
  free.flatMap((f) => {
    if (!overlaps(f, blocker)) return [f];
    const parts: Interval[] = [];
    if (blocker.start > f.start) parts.push({ start: f.start, end: blocker.start });
    if (blocker.end < f.end) parts.push({ start: blocker.end, end: f.end });
    return parts;
  });

/** Intersection of two interval sets. */
export const intersect = (a: Interval[], b: Interval[]): Interval[] =>
  a.flatMap((x) =>
    b.filter((y) => overlaps(x, y)).map((y) => ({ start: Math.max(x.start, y.start), end: Math.min(x.end, y.end) }))
  );

export const contains = (outer: Interval, inner: Interval) => outer.start <= inner.start && inner.end <= outer.end;

/** "YYYY-MM-DD" of a Date stored as a Postgres DATE (UTC midnight). */
export const isoDate = (date: Date): string => date.toISOString().slice(0, 10);

/** Parses "YYYY-MM-DD" into the UTC-midnight Date Prisma expects for @db.Date columns. */
export const parseDate = (value: string): Date => new Date(`${value}T00:00:00.000Z`);

/** 0 (Sunday) … 6 (Saturday) for a "YYYY-MM-DD" string. */
export const weekdayOf = (value: string): number => parseDate(value).getUTCDay();

/** The days of the week as {@link weekdayOf} numbers, in calendar order. */
export const WEEK_DAYS = [0, 1, 2, 3, 4, 5, 6] as const;

/**
 * Owner decision 2026-12-22: a clinic's week starts on Saturday unless the clinic says otherwise. This is the default of
 * `Organization.week_starts_on`, and what a caller reads when a row carries no value - never an implicit Sunday.
 */
export const DEFAULT_WEEK_STARTS_ON = 6;

export const addDays = (value: string, days: number): string => {
  const d = parseDate(value);
  d.setUTCDate(d.getUTCDate() + days);
  return isoDate(d);
};

/**
 * The day that starts the week containing `value`, for a clinic whose week starts on `weekStartsOn` (0 Sunday … 6
 * Saturday — `Organization.week_starts_on`). The start day is passed in on purpose: a week that starts on Sunday is a
 * choice a clinic makes, not something a helper decides on its own.
 */
export const startOfWeek = (value: string, weekStartsOn: number): string =>
  addDays(value, -((weekdayOf(value) - weekStartsOn + 7) % 7));

/** Whole days from one "YYYY-MM-DD" to another (negative when `to` is earlier). */
export const daysBetween = (from: string, to: string): number => Math.round((parseDate(to).getTime() - parseDate(from).getTime()) / 86_400_000);

/** Wall-clock date and minutes of an instant in an IANA time zone (organisation timezone, spec §5). */
export const zonedDateTime = (instant: Date, timeZone: string): { date: string; minutes: number } => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
};

/** The calendar day ("YYYY-MM-DD") an instant falls on in an IANA time zone. */
export const dateInZone = (instant: Date, timeZone: string): string => zonedDateTime(instant, timeZone).date;

/** Current wall-clock date and minutes in an IANA time zone (organisation timezone, spec §5). */
export const nowInZone = (timeZone: string): { date: string; minutes: number } => zonedDateTime(new Date(), timeZone);

/** The instant a calendar day ("YYYY-MM-DD") starts in an IANA time zone — local midnight (minute precision). */
export const startOfDayInZone = (day: string, timeZone: string): Date => {
  const utcMidnight = parseDate(day);
  const local = zonedDateTime(utcMidnight, timeZone);
  const offsetMinutes = daysBetween(day, local.date) * 1440 + local.minutes;
  return new Date(utcMidnight.getTime() - offsetMinutes * 60_000);
};
