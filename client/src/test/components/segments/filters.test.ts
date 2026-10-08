import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import fixture from '../../fixtures/segment-filters-reference.json';
import en from '../../../../public/locales/en/translation.json';
import ar from '../../../../public/locales/ar/translation.json';
import {
  DATE_MIN_YEAR, DAYS_MAX, DAYS_MIN, EMPTY_FILTER, FILTER_ERROR_KEYS, MAX_CONDITIONS, MAX_LIST, SEGMENT_FIELDS, SEGMENT_FIELD_NAMES,
  SEGMENT_OPERATORS, TEXT_MAX, filterErrorField, filterErrorLabelKey, validateFilter, type FilterError,
} from '../../../components/segments/filters';

const SERVER_FIXTURE = path.resolve(__dirname, '../../../../../server/tests/fixtures/segment-filters-reference.json');

const valueAt = (obj: unknown, dotted: string) =>
  dotted.split('.').reduce<unknown>((acc, part) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined), obj);

/** 024 T003 (research R2): the client mirror gives the same answers as `server/src/shared/segment-filters.ts` on the shared fixture. */
describe('segment filters (client mirror)', () => {
  it.skipIf(!fs.existsSync(SERVER_FIXTURE))('keeps an identical copy of the server fixture', () => {
    expect(fs.readFileSync(path.resolve(__dirname, '../../fixtures/segment-filters-reference.json'), 'utf8')).toBe(fs.readFileSync(SERVER_FIXTURE, 'utf8'));
  });

  it('lists the 17 fields with their operators and value rules, and the limits', () => {
    expect(SEGMENT_FIELD_NAMES).toEqual(fixture.fieldNames);
    expect(Object.keys(SEGMENT_FIELDS)).toEqual(fixture.fieldNames);
    expect(SEGMENT_FIELDS).toEqual(fixture.fields);
    expect(SEGMENT_OPERATORS).toEqual(fixture.operators);
    expect({ maxConditions: MAX_CONDITIONS, maxList: MAX_LIST, textMax: TEXT_MAX, daysMin: DAYS_MIN, daysMax: DAYS_MAX, dateMinYear: DATE_MIN_YEAR }).toEqual(fixture.limits);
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

  it('gives the empty filter as every active patient', () => {
    expect(validateFilter(EMPTY_FILTER)).toEqual({ ok: true, filter: { logic: 'AND', conditions: [] } });
  });

  it('words every error in both languages, with its limit where it has one', () => {
    for (const key of Object.values(FILTER_ERROR_KEYS)) {
      const error = { index: 0, key } as FilterError;
      const labelKey = filterErrorLabelKey(error);
      for (const catalogue of [en, ar]) expect(typeof valueAt(catalogue, labelKey), `${labelKey}`).toBe('string');
    }
    expect(filterErrorLabelKey({ index: 2, key: 'segment.filter.list_too_long', params: { max: 50 } })).toBe('segments.errors.list_too_long');
    for (const catalogue of [en, ar]) {
      expect(valueAt(catalogue, 'segments.errors.list_too_long')).toContain('{{max}}');
      expect(valueAt(catalogue, 'segments.errors.too_many_conditions')).toContain('{{max}}');
    }
  });
});
