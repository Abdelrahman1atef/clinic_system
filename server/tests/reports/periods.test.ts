import fixture from '../fixtures/report-periods-reference.json';
import {
  AGE_BUCKETS, GROUP_BY, MAX_DAY_GROUPING_DAYS, MAX_PERIOD_DAYS, ageBucket, bucketOf, buckets, comparisonPeriod,
  defaultGrouping, isSettled, rate, validatePeriod,
  type GroupBy,
} from '../../src/shared/report-periods';
import { DEFAULT_WEEK_STARTS_ON } from '../../src/shared/time';

/** 025 research R6 (MVP v1.20 §15 *Reporting Amendment* rule 4): the period rules against the shared reference fixture. */
describe('report period rules (shared/report-periods.ts)', () => {
  it('exposes the groupings, buckets and limits of the amendment', () => {
    expect(GROUP_BY).toEqual(['day', 'week', 'month']);
    expect(AGE_BUCKETS).toEqual(['not_due', 'd1_30', 'd31_60', 'd61_90', 'over_90']);
    expect(MAX_PERIOD_DAYS).toBe(366);
    expect(MAX_DAY_GROUPING_DAYS).toBe(92);
  });

  it.each(fixture.defaultGrouping)('defaultGrouping: $name', ({ from, to, expected }) => {
    expect(defaultGrouping(from, to)).toBe(expected);
  });

  it.each(fixture.validatePeriod)('validatePeriod: $name', ({ from, to, group_by, expected }) => {
    expect(validatePeriod(from, to, group_by as GroupBy | null)).toEqual(expected);
  });

  // The fixture's week cases are the Sunday weeks the reports used before 2026-12-22; the clinic's own week is tested below.
  it.each(fixture.bucketOf)('bucketOf($day, $group_by) = $expected', ({ day, group_by, expected }) => {
    expect(bucketOf(day, group_by as GroupBy, 0)).toBe(expected);
  });

  it.each(fixture.buckets)('buckets: $name', ({ from, to, group_by, expected }) => {
    expect(buckets(from, to, group_by as GroupBy, 0)).toEqual(expected);
  });

  // Owner decision 2026-12-22: a weekly report's buckets are the clinic's weeks — Saturday first unless the clinic chose another day.
  it('groups a weekly report from the clinic\'s default first day of the week (Saturday)', () => {
    const list = buckets('2026-10-01', '2026-10-20', 'week', DEFAULT_WEEK_STARTS_ON);
    expect(list.map((b) => b.period)).toEqual(['2026-09-26', '2026-10-03', '2026-10-10', '2026-10-17']);
    expect(list[0]).toEqual({ period: '2026-09-26', from: '2026-10-01', to: '2026-10-02' });
    // 8 October 2026 is a Thursday: its week runs 3–9 October, not 4–10.
    expect(bucketOf('2026-10-08', 'week', DEFAULT_WEEK_STARTS_ON)).toBe('2026-10-03');
  });

  it('groups a weekly report from Sunday when the clinic says its week starts on Sunday', () => {
    expect(buckets('2026-10-01', '2026-10-20', 'week', 0).map((b) => b.period)).toEqual(['2026-09-27', '2026-10-04', '2026-10-11', '2026-10-18']);
  });

  it('every day of a period falls in exactly one of its buckets', () => {
    for (const groupBy of GROUP_BY) {
      const list = buckets('2026-12-15', '2027-02-10', groupBy, DEFAULT_WEEK_STARTS_ON);
      expect(list[0].from).toBe('2026-12-15');
      expect(list[list.length - 1].to).toBe('2027-02-10');
      for (let i = 1; i < list.length; i += 1) {
        expect(list[i].from > list[i - 1].to).toBe(true);
        expect(list[i].period).toBe(bucketOf(list[i].from, groupBy, DEFAULT_WEEK_STARTS_ON));
      }
    }
  });

  it.each(fixture.comparisonPeriod)('comparisonPeriod: $name', ({ from, to, expected }) => {
    expect(comparisonPeriod(from, to)).toEqual(expected);
  });

  it.each(fixture.rate)('rate($part, $whole) = $expected', ({ part, whole, expected }) => {
    expect(rate(part, whole)).toBe(expected);
  });

  it.each(fixture.ageBucket)('ageBucket($due_date, $today) = $expected', ({ due_date, today, expected }) => {
    expect(ageBucket(due_date, today)).toBe(expected);
  });

  it.each(fixture.isSettled)('isSettled($date, $status, $today) = $expected', ({ date, status, today, expected }) => {
    expect(isSettled(date, status, today)).toBe(expected);
  });
});
