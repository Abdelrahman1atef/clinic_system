import fs from 'fs';
import path from 'path';
import {
  GLUCOSE_TIMINGS, INTAKE_FIELDS, INTAKE_FIELD_NAMES, MAX_INTAKE_NOTES, bmi, isEmptyIntake, isValidIntakeValue,
  type IntakeFieldName, type IntakeValues,
} from '../../src/shared/intake';

interface ValueCase {
  valid: number[];
  below: number;
  above: number;
  too_many_decimals: number;
}

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/intake-reference.json'), 'utf8')) as {
  fields: Record<IntakeFieldName, { min: number; max: number; decimals: number; unit: string }>;
  values: Record<IntakeFieldName, ValueCase>;
  not_numbers: unknown[];
  bmi: { weight: number | null; height: number | null; bmi: number | null }[];
  empty: { values: IntakeValues; empty: boolean }[];
};

/** 020 research R5: the intake rules (MVP v1.15 §9 `VisitIntake`, rule 17) against the shared fixture. */
describe('shared/intake rules', () => {
  it('lists the nine values with the ranges, decimals and units of the data model', () => {
    expect(INTAKE_FIELD_NAMES).toEqual([
      'systolic', 'diastolic', 'pulse', 'respiratory_rate', 'temperature', 'oxygen_saturation', 'blood_glucose', 'weight', 'height',
    ]);
    expect(INTAKE_FIELDS).toEqual(fixture.fields);
    expect(Object.keys(fixture.values)).toEqual([...INTAKE_FIELD_NAMES]);
    expect(GLUCOSE_TIMINGS).toEqual(['fasting', 'random']);
    expect(MAX_INTAKE_NOTES).toBe(1000);
  });

  describe.each(INTAKE_FIELD_NAMES)('%s', (field) => {
    const rule = fixture.fields[field];
    const cases = fixture.values[field];

    it('accepts its minimum, its maximum and values in between', () => {
      expect(isValidIntakeValue(field, rule.min)).toBe(true);
      expect(isValidIntakeValue(field, rule.max)).toBe(true);
      for (const value of cases.valid) expect(isValidIntakeValue(field, value)).toBe(true);
    });

    it('refuses a value below or above the range', () => {
      expect(cases.below).toBeLessThan(rule.min);
      expect(cases.above).toBeGreaterThan(rule.max);
      expect(isValidIntakeValue(field, cases.below)).toBe(false);
      expect(isValidIntakeValue(field, cases.above)).toBe(false);
    });

    it('refuses a value with too many decimals', () => {
      expect(cases.too_many_decimals).toBeGreaterThan(rule.min);
      expect(cases.too_many_decimals).toBeLessThan(rule.max);
      expect(isValidIntakeValue(field, cases.too_many_decimals)).toBe(false);
    });

    it('refuses anything that is not a finite number', () => {
      for (const value of [...fixture.not_numbers, Number.NaN, Number.POSITIVE_INFINITY, undefined]) {
        expect(isValidIntakeValue(field, value)).toBe(false);
      }
    });
  });

  it('computes the body-mass index to one decimal, only from a weight and a height in range', () => {
    for (const c of fixture.bmi) expect({ ...c, bmi: bmi(c.weight, c.height) }).toEqual(c);
    expect(bmi(undefined, 172)).toBeNull();
    expect(bmi(74.5, undefined)).toBeNull();
  });

  it('calls an intake empty when it has no value and no note', () => {
    for (const c of fixture.empty) expect({ ...c, empty: isEmptyIntake(c.values) }).toEqual(c);
    expect(isEmptyIntake(null)).toBe(true);
    expect(isEmptyIntake(undefined)).toBe(true);
  });
});
