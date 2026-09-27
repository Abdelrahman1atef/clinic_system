import { describe, expect, it } from 'vitest';
import { addDays, localToday } from '../../utils/date';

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
