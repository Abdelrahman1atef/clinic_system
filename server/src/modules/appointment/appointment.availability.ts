import { contains, fromMinutes, intersect, isoDate, overlaps, subtract, toMinutes, type Interval } from '../../shared/time';

export interface HoursRow {
  start_time: string;
  end_time: string;
  break_start: string | null;
  break_end: string | null;
}

export interface ScheduleRow {
  start_time: string;
  end_time: string;
  slot_duration: number;
}

export interface BookingRow {
  start_time: string;
  end_time: string;
}

export interface AvailabilityInput {
  /** Branch working-hours rows for the weekday (spec §5). */
  hours: HoursRow[];
  /** Provider schedule rows for the weekday (spec §6). */
  schedule: ScheduleRow[];
  /**
   * Audit 2026-10-19 (A2-1, spec §8 rule 1): the provider has a schedule at this branch (any weekday). Then a weekday with no
   * rows is a day off; only a provider with no schedule at all falls back to the branch hours (documented assumption).
   */
  scheduled?: boolean;
  /** True when the date is a holiday (exact or recurring) — spec §8 rule 1 / §21 case 2. */
  holiday: boolean;
  /** Provider's blocking appointments that day. */
  bookings: BookingRow[];
}

const toInterval = (row: { start_time: string; end_time: string }): Interval => ({ start: toMinutes(row.start_time), end: toMinutes(row.end_time) });

/** Opening intervals of the branch for the day with breaks removed. */
export const openIntervals = (hours: HoursRow[]): Interval[] =>
  hours.flatMap((h) => {
    let free: Interval[] = [toInterval(h)];
    if (h.break_start && h.break_end) free = subtract(free, { start: toMinutes(h.break_start), end: toMinutes(h.break_end) });
    return free;
  });

/** Intervals in which the provider can be booked (before existing bookings are removed). */
export const availableIntervals = (input: AvailabilityInput): Interval[] => {
  if (input.holiday) return [];
  const open = openIntervals(input.hours);
  if (input.schedule.length === 0) return input.scheduled ? [] : open;
  return intersect(open, input.schedule.map(toInterval));
};

/** Free intervals after subtracting the provider's bookings. */
export const freeIntervals = (input: AvailabilityInput): Interval[] =>
  input.bookings.reduce((free, b) => subtract(free, toInterval(b)), availableIntervals(input));

/** Slot step: the provider's slot_duration when scheduled, else the default. */
export const slotStep = (schedule: ScheduleRow[], fallback: number) => schedule[0]?.slot_duration ?? fallback;

/**
 * Start times (HH:mm) at `step` intervals where an appointment of `duration` minutes fits entirely
 * inside one free interval (spec §8 "Available slots calculation").
 */
export const slots = (input: AvailabilityInput, duration: number, step: number, notBefore = 0): string[] => {
  const result: string[] = [];
  for (const free of freeIntervals(input)) {
    // Align to the availability start, not to midnight, so 09:15 openings produce 09:15, 09:45, …
    for (let t = free.start; t + duration <= free.end; t += step) {
      if (t >= notBefore) result.push(fromMinutes(t));
    }
  }
  return result;
};

export type Refusal = 'holiday' | 'outside_hours' | 'outside_schedule' | null;

/** Why a candidate interval cannot be booked at all (independent of other appointments). */
export const refusalFor = (input: AvailabilityInput, candidate: Interval): Refusal => {
  if (input.holiday) return 'holiday';
  const open = openIntervals(input.hours);
  if (!open.some((o) => contains(o, candidate))) return 'outside_hours';
  if ((input.scheduled || input.schedule.length > 0) && !input.schedule.map(toInterval).some((s) => contains(s, candidate))) return 'outside_schedule';
  return null;
};

export const clashes = (bookings: BookingRow[], candidate: Interval) => bookings.some((b) => overlaps(toInterval(b), candidate));

/** Whether `date` (YYYY-MM-DD) matches a recurring holiday stored on another year. */
export const matchesRecurring = (date: string, recurring: { date: Date }[]) =>
  recurring.some((h) => isoDate(h.date).slice(5) === date.slice(5));

export interface DayAvailability {
  date: string;
  input: AvailabilityInput;
}

export interface FirstFreeSlot {
  date: string;
  start_time: string;
  end_time: string;
  duration: number;
}

/**
 * The first slot of `duration` minutes over consecutive days (spec §8 "Next available", 015 R6). `stepFor` gives the slot
 * step of a day's schedule; on `today.date` only starts at or after `today.minutes` count, earlier dates are skipped.
 */
export const firstFreeSlot = (
  days: Iterable<DayAvailability>,
  duration: number,
  stepFor: (schedule: ScheduleRow[]) => number,
  today: { date: string; minutes: number }
): FirstFreeSlot | null => {
  for (const day of days) {
    if (day.date < today.date) continue;
    const notBefore = day.date === today.date ? today.minutes : 0;
    const [first] = slots(day.input, duration, stepFor(day.input.schedule), notBefore);
    if (first) return { date: day.date, start_time: first, end_time: fromMinutes(toMinutes(first) + duration), duration };
  }
  return null;
};
