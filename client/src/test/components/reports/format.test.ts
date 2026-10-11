import { describe, it, expect } from 'vitest';
import { bucketLabel, clockTime, formatDelta, formatNumber, formatPercent } from '../../../components/reports/format';

/** 025 contracts/ui.md (*ReportTotals*, FR-038): rates and changes in both languages. */
describe('report formatting', () => {
  it('writes a rate as a percentage with at most one decimal, — when there is none', () => {
    expect(formatPercent(0.1, 'en')).toBe('10%');
    expect(formatPercent(0.0714, 'en')).toBe('7.1%');
    expect(formatPercent(0.8683, 'en')).toBe('86.8%');
    expect(formatPercent(0, 'en')).toBe('0%');
    expect(formatPercent(null, 'en')).toBe('—');
    expect(formatPercent(undefined, 'en')).toBe('—');
  });

  it('uses Arabic-Indic digits in Arabic', () => {
    expect(formatPercent(0.1, 'ar')).toMatch(/١٠/);
    expect(formatPercent(0.1, 'ar')).not.toMatch(/10/);
    expect(formatNumber(2.5, 'ar')).toBe('٢٫٥');
    expect(formatNumber(2.5, 'en')).toBe('2.5');
  });

  it('tells a change of money or counts as a percentage of the previous value', () => {
    expect(formatDelta(112, 100, 'en')).toEqual({ direction: 'up', amount: '12%', unit: 'percent' });
    expect(formatDelta(90, 100, 'en')).toEqual({ direction: 'down', amount: '10%', unit: 'percent' });
    expect(formatDelta(100, 100, 'en')).toEqual({ direction: 'flat', amount: '0%', unit: 'percent' });
    // A negative previous value: the change is still against its size.
    expect(formatDelta(-50, -100, 'en')).toEqual({ direction: 'up', amount: '50%', unit: 'percent' });
  });

  it('has no percentage of nothing: up or down from zero', () => {
    expect(formatDelta(50, 0, 'en')).toEqual({ direction: 'up', amount: null, unit: 'percent' });
    expect(formatDelta(-5, 0, 'en')).toEqual({ direction: 'down', amount: null, unit: 'percent' });
    expect(formatDelta(0, 0, 'en')).toEqual({ direction: 'flat', amount: '0%', unit: 'percent' });
  });

  it('tells a change of a rate in percentage points', () => {
    expect(formatDelta(0.125, 0.1, 'en', { points: true })).toEqual({ direction: 'up', amount: '2.5', unit: 'points' });
    expect(formatDelta(0.1, 0.1136, 'en', { points: true })).toEqual({ direction: 'down', amount: '1.4', unit: 'points' });
  });

  it('has no change without both values', () => {
    expect(formatDelta(10, null, 'en')).toBeNull();
    expect(formatDelta(null, 10, 'en')).toBeNull();
    expect(formatDelta(0.1, undefined, 'en', { points: true })).toBeNull();
  });

  it('reads the time of an instant on the device clock', () => {
    const at = new Date(2026, 9, 8, 9, 5);
    expect(clockTime(at.toISOString())).toBe('09:05');
    expect(clockTime('not a date')).toBe('');
  });

  // 025 T022: a report row's period, short — a day, a week (clipped dates), a month.
  it("names a row's period by its grouping, in both languages", () => {
    expect(bucketLabel({ period: '2026-09-03', from: '2026-09-03', to: '2026-09-03' }, 'day', 'en')).toBe('3 Sept');
    expect(bucketLabel({ period: '2026-08-30', from: '2026-09-01', to: '2026-09-05' }, 'week', 'en')).toMatch(/^1\s?–\s?5 Sept$/);
    expect(bucketLabel({ period: '2026-09-27', from: '2026-09-27', to: '2026-10-03' }, 'week', 'en')).toMatch(/^27 Sept\s–\s3 Oct$/);
    expect(bucketLabel({ period: '2026-09-01', from: '2026-09-01', to: '2026-09-30' }, 'month', 'en')).toBe('Sept 2026');
    expect(bucketLabel({ period: '2026-09-03', from: '2026-09-03', to: '2026-09-03' }, 'day', 'ar')).toMatch(/٣/);
  });
});
