import { Gender, ReferralSource } from '@prisma/client';
import fixture from '../fixtures/segment-filters-reference.json';
import {
  DATE_MIN_YEAR, DAYS_MAX, DAYS_MIN, EMPTY_FILTER, MAX_CONDITIONS, MAX_LIST, SEGMENT_FIELDS, SEGMENT_FIELD_NAMES, SEGMENT_OPERATORS, TEXT_MAX,
  filterErrorField, isIsoDate, validateFilter, type FilterError,
} from '../../src/shared/segment-filters';

/**
 * 024 T003 (research R2; MVP v1.19 §14 *Supported Filter Fields*, rules 7–8): the filter catalogue and its validation.
 * The client mirror (`client/src/components/segments/filters.ts`) runs the same fixture.
 */
describe('segment filters', () => {
  it('lists the 17 fields of the v1.19 table with their operators and value rules', () => {
    expect(SEGMENT_FIELD_NAMES).toEqual(fixture.fieldNames);
    expect(SEGMENT_FIELD_NAMES).toHaveLength(17);
    expect(Object.keys(SEGMENT_FIELDS)).toEqual(fixture.fieldNames);
    expect(SEGMENT_FIELDS).toEqual(fixture.fields);
    expect(SEGMENT_OPERATORS).toEqual(fixture.operators);
    // Every operator a field takes is a known one, and every known operator is used by some field.
    const used = new Set(Object.values(SEGMENT_FIELDS).flatMap((rule) => rule.operators));
    expect([...used].sort()).toEqual([...SEGMENT_OPERATORS].sort());
  });

  it('has the limits of the amendment (20 conditions, lists of 1–50, texts of 1–100, 1–3 650 days)', () => {
    expect({ maxConditions: MAX_CONDITIONS, maxList: MAX_LIST, textMax: TEXT_MAX, daysMin: DAYS_MIN, daysMax: DAYS_MAX, dateMinYear: DATE_MIN_YEAR }).toEqual(fixture.limits);
  });

  it('offers exactly the gender and referral source values of the Prisma enums', () => {
    expect([...(SEGMENT_FIELDS.gender.values ?? [])].sort()).toEqual(Object.values(Gender).sort());
    expect([...(SEGMENT_FIELDS.referral_source.values ?? [])].sort()).toEqual(Object.values(ReferralSource).sort());
  });

  it.each(fixture.valid)('accepts and normalises: $name', ({ input, expected }) => {
    expect(validateFilter(input)).toEqual({ ok: true, filter: expected });
  });

  it.each(fixture.invalid)('refuses: $name', ({ input, errors }) => {
    expect(validateFilter(input)).toEqual({ ok: false, errors });
  });

  it.each(fixture.errorFields)('maps an error to its request field: $field', ({ error, field }) => {
    expect(filterErrorField(error as FilterError)).toBe(field);
  });

  it('accepts its own output again unchanged (normalisation is stable)', () => {
    for (const { expected } of fixture.valid) expect(validateFilter(expected)).toEqual({ ok: true, filter: expected });
  });

  it('refuses values JSON cannot carry (NaN, Infinity, undefined) and writes -0 as 0', () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, undefined]) {
      expect(validateFilter({ conditions: [{ field: 'age', operator: 'eq', value }] })).toEqual({ ok: false, errors: [{ index: 0, key: 'segment.filter.invalid_value' }] });
    }
    const result = validateFilter({ conditions: [{ field: 'outstanding_balance', operator: 'gte', value: -0 }] });
    expect(result.ok && Object.is(result.filter.conditions[0].value, 0)).toBe(true);
  });

  it('does not change its input', () => {
    const input = { logic: 'or', conditions: [{ field: 'city', operator: 'in', value: [' Riyadh', 'riyadh'] }] };
    const copy = JSON.parse(JSON.stringify(input));
    validateFilter(input);
    expect(input).toEqual(copy);
  });

  it('knows real calendar days only, from 1900', () => {
    expect(['2024-02-29', '2026-10-08', '1900-01-01', '9999-12-31'].every(isIsoDate)).toBe(true);
    expect(['2023-02-29', '2026-04-31', '1899-12-31', '0099-01-01', '2026-10-8', ''].some(isIsoDate)).toBe(false);
  });

  it('gives the empty filter as every active patient', () => {
    expect(EMPTY_FILTER).toEqual({ logic: 'AND', conditions: [] });
    expect(validateFilter(EMPTY_FILTER)).toEqual({ ok: true, filter: EMPTY_FILTER });
  });
});
