import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import fixture from '../../fixtures/report-periods-reference.json';
import {
  AGE_BUCKETS, DEFAULT_PRESET, GROUP_BY, MAX_DAY_GROUPING_DAYS, MAX_PERIOD_DAYS, PERIOD_CHOICES, PERIOD_PRESETS,
  ageBucket, bucketOf, buckets, comparisonPeriod, defaultGrouping, isPeriodPreset, isSettled, periodLabel, presetRange,
  rate, validatePeriod,
  type GroupBy,
} from '../../../components/reports/periods';
import { DEFAULT_WEEK_STARTS_ON } from '../../../utils/date';

const SERVER_FIXTURE = path.resolve(__dirname, '../../../../../server/tests/fixtures/report-periods-reference.json');

/** 025 research R6: the client mirror gives the server's answers on the shared fixture (MVP v1.20 §15 rule 4). */
describe('report period rules (client mirror)', () => {
  it.skipIf(!fs.existsSync(SERVER_FIXTURE))('keeps an identical copy of the server fixture', () => {
    expect(JSON.parse(fs.readFileSync(SERVER_FIXTURE, 'utf8'))).toEqual(fixture);
  });

  it('has the same groupings, buckets and limits', () => {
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
  it.each(fixture.bucketOf)('bucketOf($day, $group_by)', ({ day, group_by, expected }) => {
    expect(bucketOf(day, group_by as GroupBy, 0)).toBe(expected);
  });

  it.each(fixture.buckets)('buckets: $name', ({ from, to, group_by, expected }) => {
    expect(buckets(from, to, group_by as GroupBy, 0)).toEqual(expected);
  });

  // Owner decision 2026-12-22: the clinic's weeks start on its first day of the week (Saturday by default).
  it('groups a weekly report from the clinic\'s default first day of the week (Saturday)', () => {
    expect(buckets('2026-10-01', '2026-10-20', 'week', DEFAULT_WEEK_STARTS_ON).map((b) => b.period)).toEqual([
      '2026-09-26', '2026-10-03', '2026-10-10', '2026-10-17',
    ]);
    // 8 October 2026 is a Thursday: its week runs 3–9 October, not 4–10.
    expect(bucketOf('2026-10-08', 'week', DEFAULT_WEEK_STARTS_ON)).toBe('2026-10-03');
  });

  it.each(fixture.comparisonPeriod)('comparisonPeriod: $name', ({ from, to, expected }) => {
    expect(comparisonPeriod(from, to)).toEqual(expected);
  });

  it.each(fixture.rate)('rate($part, $whole)', ({ part, whole, expected }) => {
    expect(rate(part, whole)).toBe(expected);
  });

  it.each(fixture.ageBucket)('ageBucket($due_date, $today)', ({ due_date, today, expected }) => {
    expect(ageBucket(due_date, today)).toBe(expected);
  });

  it.each(fixture.isSettled)('isSettled($date, $status, $today)', ({ date, status, today, expected }) => {
    expect(isSettled(date, status, today)).toBe(expected);
  });
});

describe('period presets (client only)', () => {
  it('offers the five presets and Custom, This month by default', () => {
    expect(PERIOD_PRESETS).toEqual(['today', 'this_week', 'this_month', 'last_month', 'this_year']);
    expect(PERIOD_CHOICES).toEqual([...PERIOD_PRESETS, 'custom']);
    expect(DEFAULT_PRESET).toBe('this_month');
    expect(isPeriodPreset('last_month')).toBe(true);
    expect(isPeriodPreset('custom')).toBe(false);
    expect(isPeriodPreset('yesterday')).toBe(false);
  });

  it.each([
    ['today', '2026-10-08', { from: '2026-10-08', to: '2026-10-08' }],
    ['this_week', '2026-10-08', { from: '2026-10-04', to: '2026-10-08' }],
    ['this_week', '2026-10-04', { from: '2026-10-04', to: '2026-10-04' }],
    ['this_week', '2027-01-02', { from: '2026-12-27', to: '2027-01-02' }],
    ['this_month', '2026-10-08', { from: '2026-10-01', to: '2026-10-08' }],
    ['last_month', '2026-10-08', { from: '2026-09-01', to: '2026-09-30' }],
    ['last_month', '2026-03-31', { from: '2026-02-01', to: '2026-02-28' }],
    ['last_month', '2028-03-15', { from: '2028-02-01', to: '2028-02-29' }],
    ['last_month', '2027-01-10', { from: '2026-12-01', to: '2026-12-31' }],
    ['this_year', '2026-10-08', { from: '2026-01-01', to: '2026-10-08' }],
  ] as const)('%s on %s', (preset, today, expected) => {
    // The table above is the Sunday week the reports used before 2026-12-22; the clinic's week is the next table.
    expect(presetRange(preset, today, 0)).toEqual(expected);
  });

  // Owner decision 2026-12-22: *This week* starts on the clinic's first day of the week — Saturday unless it chose another day.
  it.each([
    ['this_week', '2026-10-08', 6, { from: '2026-10-03', to: '2026-10-08' }],
    ['this_week', '2026-10-03', 6, { from: '2026-10-03', to: '2026-10-03' }],
    // 2 January 2027 is a Saturday: with the week starting on Saturday, today is its first day and the week is that one day.
    ['this_week', '2027-01-02', 6, { from: '2027-01-02', to: '2027-01-02' }],
    ['this_week', '2026-10-08', 0, { from: '2026-10-04', to: '2026-10-08' }],
  ] as const)('%s on %s with the week starting on day %s', (preset, today, weekStartsOn, expected) => {
    expect(presetRange(preset, today, weekStartsOn)).toEqual(expected);
  });

  it('compares each preset as the amendment says', () => {
    expect(comparisonPeriod(presetRange('this_month', '2026-10-08', DEFAULT_WEEK_STARTS_ON).from, '2026-10-08')).toEqual({ from: '2026-09-01', to: '2026-09-08' });
    const last = presetRange('last_month', '2026-10-08', DEFAULT_WEEK_STARTS_ON);
    expect(comparisonPeriod(last.from, last.to)).toEqual({ from: '2026-08-01', to: '2026-08-31' });
    expect(comparisonPeriod('2026-01-01', '2026-10-08')).toEqual({ from: '2025-01-01', to: '2025-10-08' });
  });

  it('labels a period in the reader\'s language (Gregorian, Arabic-Indic digits in Arabic)', () => {
    expect(periodLabel('2026-09-01', '2026-09-08', 'en')).toMatch(/^1\s*–\s*8 Sept? 2026$/);
    expect(periodLabel('2026-10-08', '2026-10-08', 'en')).toMatch(/^8 Oct 2026$/);
    const ar = periodLabel('2026-09-01', '2026-09-08', 'ar');
    expect(ar).toContain('٢٠٢٦');
    expect(ar).toContain('سبتمبر');
    expect(periodLabel('2026-12-25', '2027-01-05', 'en')).toMatch(/2026.*2027/);
  });
});
