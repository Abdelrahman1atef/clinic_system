import { describe, it, expect } from 'vitest';
import { ageParts } from '../../utils/date';

describe('ageParts', () => {
  it.each([
    ['1990-05-01', '2026-09-30', { years: 36, months: 4, days: 29 }],
    ['2020-01-31', '2020-03-01', { years: 0, months: 1, days: 1 }],
    ['2019-02-28', '2020-02-28', { years: 1, months: 0, days: 0 }],
    ['2000-12-31', '2001-01-01', { years: 0, months: 0, days: 1 }],
    ['2026-09-30', '2026-09-30', { years: 0, months: 0, days: 0 }],
    ['2000-10-15', '2026-09-30', { years: 25, months: 11, days: 15 }],
  ])('%s on %s', (birth, today, expected) => {
    expect(ageParts(birth, today)).toEqual(expected);
  });

  it('is null for a future birth date', () => {
    expect(ageParts('2030-01-01', '2026-09-30')).toBeNull();
  });
});
