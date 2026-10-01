import { describe, it, expect } from 'vitest';
import fixture from '../../fixtures/intake-reference.json';
import {
  GLUCOSE_TIMINGS, INTAKE_FIELDS, INTAKE_FIELD_NAMES, MAX_INTAKE_NOTES, bmi, canReadOnAppointment, canRecordInVisit, canRecordOnAppointment,
  isEmptyIntake, isValidIntakeValue, parseNumber, summaryLine,
  type IntakeFieldName, type IntakeValues,
} from '../../../components/intake/intake';
import i18n from '../../../i18n';
import { switchLanguage } from '../../setup';
import { intake, partialIntake } from './fixtures';

const t = i18n.t.bind(i18n);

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

describe('summaryLine (contracts/ui.md §5)', () => {
  it('puts the recorded values in one line', () => {
    expect(summaryLine(partialIntake({ systolic: 120, diastolic: 80, pulse: 72, temperature: 36.8, bmi: 25.2 }), t)).toBe('BP 120/80 · Pulse 72 · Temp 36.8 °C · BMI 25.2');
    expect(summaryLine(intake(), t)).toBe('BP 120/80 · Pulse 72 · RR 16 · Temp 36.8 °C · SpO₂ 98% · Glucose 110 mg/dL · Weight 74.5 kg · Height 172 cm · BMI 25.2');
  });

  it('skips what was not recorded and is empty for a note-only intake', () => {
    expect(summaryLine(partialIntake({ weight: 80 }), t)).toBe('Weight 80 kg');
    expect(summaryLine(partialIntake({ systolic: 130 }), t)).toBe('BP 130/—');
    expect(summaryLine(partialIntake({ notes: 'Only a note' }), t)).toBe('');
  });

  it('follows the interface language', async () => {
    await switchLanguage('ar');
    expect(summaryLine(partialIntake({ systolic: 120, diastolic: 80, temperature: 36.8 }), t)).toBe('الضغط ١٢٠/٨٠ · الحرارة ٣٦٫٨ °م');
  });
});

describe('who may read or record where (MVP §9 rule 18)', () => {
  const can = (...granted: string[]) => (resource: string, action: string) => granted.includes(`${resource}:${action}`);
  const today = '2026-10-01';

  it('reads on an appointment with appointments:read and record_intake or encounters:read', () => {
    expect(canReadOnAppointment(can('appointments:read', 'encounters:record_intake'))).toBe(true);
    expect(canReadOnAppointment(can('appointments:read', 'encounters:read'))).toBe(true);
    expect(canReadOnAppointment(can('appointments:read'))).toBe(false);
    expect(canReadOnAppointment(can('encounters:record_intake', 'encounters:read'))).toBe(false);
  });

  it('records on today\'s scheduled, confirmed or checked-in appointment, or an in-progress one', () => {
    const desk = can('appointments:read', 'encounters:record_intake');
    for (const status of ['scheduled', 'confirmed', 'checked_in']) {
      expect(canRecordOnAppointment(desk, { status, date: `${today}T00:00:00.000Z` }, today)).toBe(true);
      expect(canRecordOnAppointment(desk, { status, date: '2026-10-02T00:00:00.000Z' }, today)).toBe(false);
    }
    expect(canRecordOnAppointment(desk, { status: 'in_progress', date: '2026-09-30T00:00:00.000Z' }, today)).toBe(true);
    for (const status of ['completed', 'cancelled', 'no_show']) {
      expect(canRecordOnAppointment(desk, { status, date: `${today}T00:00:00.000Z` }, today)).toBe(false);
    }
    expect(canRecordOnAppointment(can('appointments:read', 'encounters:read'), { status: 'checked_in', date: today }, today)).toBe(false);
  });

  it('records in an in-progress visit with encounters:read and record_intake', () => {
    const clinician = can('encounters:read', 'encounters:record_intake');
    expect(canRecordInVisit(clinician, { status: 'in_progress' })).toBe(true);
    expect(canRecordInVisit(clinician, { status: 'completed' })).toBe(false);
    expect(canRecordInVisit(clinician, { status: 'cancelled' })).toBe(false);
    expect(canRecordInVisit(can('encounters:read'), { status: 'in_progress' })).toBe(false);
    expect(canRecordInVisit(can('encounters:record_intake'), { status: 'in_progress' })).toBe(false);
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
