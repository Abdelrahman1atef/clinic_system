import { describe, expect, it } from 'vitest';
import { addDays, addMonths, formatDay, localToday } from '../../utils/date';

describe('localToday (013 B007-6)', () => {
  it('uses the local calendar date, not the UTC one', () => {
    expect(localToday(new Date(2026, 8, 28, 0, 30))).toBe('2026-09-28');
    expect(localToday(new Date(2026, 0, 1, 23, 59))).toBe('2026-01-01');
  });
});

describe('addDays', () => {
  it('rolls over months and years in both directions', () => {
    expect(addDays('2026-09-30', 1)).toBe('2026-10-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-10-11', -7)).toBe('2026-10-04');
  });
});

describe('addMonths (014 R12)', () => {
  it('adds calendar months and clamps to the last day of the month', () => {
    expect(addMonths('2026-09-27', 1)).toBe('2026-10-27');
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-09-30', 6)).toBe('2027-03-30');
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28');
  });
});

/** Audit F-014: a plain day is written like every other date on screen, never as ISO text, and no time zone moves it. */
describe('formatDay', () => {
  it('writes day/month/year in English and the same day in Arabic', () => {
    expect(formatDay('2026-10-23', 'en')).toBe('23/10/2026');
    expect(formatDay('2026-10-23T00:00:00.000Z', 'en')).toBe('23/10/2026');
    // The Arabic interface writes the same day with its own digits (and a direction mark between the parts).
    expect(formatDay('2026-01-05', 'ar').replace(/\u200f/g, '')).toBe('٠٥/٠١/٢٠٢٦');
  });

  it('hands back text that is not a day unchanged', () => {
    expect(formatDay('soon', 'en')).toBe('soon');
  });
});
