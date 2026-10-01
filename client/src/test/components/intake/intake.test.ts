import { describe, it, expect } from 'vitest';
import fixture from '../../fixtures/intake-reference.json';
import {
  GLUCOSE_TIMINGS, INTAKE_FIELDS, INTAKE_FIELD_NAMES, MAX_INTAKE_NOTES, bmi, isEmptyIntake, isValidIntakeValue, parseNumber,
  type IntakeFieldName, type IntakeValues,
} from '../../../components/intake/intake';

const values = fixture.values as Record<IntakeFieldName, { valid: number[]; below: number; above: number; too_many_decimals: number }>;

/** 020 research R5: the client mirror gives the same answers as `server/src/shared/intake.ts` on the shared fixture. */
describe('intake rules mirror (parity with the server fixture)', () => {
  it('has the same fields, ranges, decimals and units', () => {
    expect(INTAKE_FIELD_NAMES).toEqual(Object.keys(fixture.fields));
    expect(INTAKE_FIELDS).toEqual(fixture.fields);
    expect(GLUCOSE_TIMINGS).toEqual(['fasting', 'random']);
    expect(MAX_INTAKE_NOTES).toBe(1000);
  });

  it.each(INTAKE_FIELD_NAMES)('%s: accepts the range and refuses below, above and too many decimals', (field) => {
    const rule = INTAKE_FIELDS[field];
    expect(isValidIntakeValue(field, rule.min)).toBe(true);
    expect(isValidIntakeValue(field, rule.max)).toBe(true);
    for (const value of values[field].valid) expect(isValidIntakeValue(field, value)).toBe(true);
    expect(isValidIntakeValue(field, values[field].below)).toBe(false);
    expect(isValidIntakeValue(field, values[field].above)).toBe(false);
    expect(isValidIntakeValue(field, values[field].too_many_decimals)).toBe(false);
    for (const value of [...fixture.not_numbers, Number.NaN, undefined]) expect(isValidIntakeValue(field, value)).toBe(false);
  });

  it('computes the same body-mass index', () => {
    for (const c of fixture.bmi) expect({ ...c, bmi: bmi(c.weight, c.height) }).toEqual(c);
  });

  it('agrees on what an empty intake is', () => {
    for (const c of fixture.empty) expect({ ...c, empty: isEmptyIntake(c.values as unknown as IntakeValues) }).toEqual(c);
    expect(isEmptyIntake(null)).toBe(true);
  });
});

describe('parseNumber (020 research R8)', () => {
  it('reads plain numbers and treats an empty field as not recorded', () => {
    expect(parseNumber('120')).toBe(120);
    expect(parseNumber(' 36.8 ')).toBe(36.8);
    expect(parseNumber('')).toBeNull();
    expect(parseNumber('   ')).toBeNull();
  });

  it('folds Arabic-Indic digits and the Arabic decimal separator', () => {
    expect(parseNumber('١٢٠')).toBe(120);
    expect(parseNumber('٣٦٫٨')).toBe(36.8);
    expect(parseNumber('۷۲')).toBe(72);
    expect(parseNumber('74,5')).toBe(74.5);
  });

  it('answers NaN for anything that is not a number', () => {
    for (const text of ['abc', '12a', '1.2.3', '-5', '1e3', '٫']) expect(Number.isNaN(parseNumber(text))).toBe(true);
  });
});
