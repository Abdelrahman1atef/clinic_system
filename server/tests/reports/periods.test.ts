import fixture from '../fixtures/report-periods-reference.json';
import {
  AGE_BUCKETS, GROUP_BY, MAX_DAY_GROUPING_DAYS, MAX_PERIOD_DAYS, ageBucket, bucketOf, buckets, comparisonPeriod,
  defaultGrouping, isSettled, rate, validatePeriod,
  type GroupBy,
} from '../../src/shared/report-periods';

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

  it.each(fixture.bucketOf)('bucketOf($day, $group_by) = $expected', ({ day, group_by, expected }) => {
    expect(bucketOf(day, group_by as GroupBy)).toBe(expected);
  });

  it.each(fixture.buckets)('buckets: $name', ({ from, to, group_by, expected }) => {
    expect(buckets(from, to, group_by as GroupBy)).toEqual(expected);
  });

  it('every day of a period falls in exactly one of its buckets', () => {
    for (const groupBy of GROUP_BY) {
      const list = buckets('2026-12-15', '2027-02-10', groupBy);
      expect(list[0].from).toBe('2026-12-15');
      expect(list[list.length - 1].to).toBe('2027-02-10');
      for (let i = 1; i < list.length; i += 1) {
        expect(list[i].from > list[i - 1].to).toBe(true);
        expect(list[i].period).toBe(bucketOf(list[i].from, groupBy));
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
