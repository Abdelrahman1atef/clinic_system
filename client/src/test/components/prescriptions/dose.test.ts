import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import fixture from '../../fixtures/dose-reference.json';
import {
  DOSE_FREQUENCIES, courseEnd, dailyMg, defaultMgPerKg, doseFromWeight, isChild, quantityFor, timesPerDay,
  type DailyMgInput, type DoseFrequency, type PaediatricLimits, type QuantityInput, type WeightDoseInput,
} from '../../../components/prescriptions/dose';

const SERVER_FIXTURE = path.resolve(__dirname, '../../../../../server/tests/fixtures/dose-reference.json');

/** 053 (MVP v1.51 §28 RX6, RX9, RX14, SC-002): the client's dose arithmetic gives the server's answers on the shared cases. */
describe('prescription dose arithmetic (client mirror)', () => {
  it.skipIf(!fs.existsSync(SERVER_FIXTURE))('keeps an identical copy of the server fixture', () => {
    expect(JSON.parse(fs.readFileSync(SERVER_FIXTURE, 'utf8'))).toEqual(fixture);
  });

  it('knows how many doses a day each frequency is', () => {
    for (const frequency of DOSE_FREQUENCIES) expect(timesPerDay(frequency)).toBe(fixture.times_per_day[frequency]);
  });

  it.each(fixture.quantity.map((c) => [c.name, c] as const))('quantity: %s', (_name, c) => {
    expect(quantityFor(c.input as QuantityInput)).toEqual(c.expected);
  });

  it.each(fixture.daily_mg.map((c) => [c.name, c] as const))('daily mg: %s', (_name, c) => {
    expect(dailyMg(c.input as DailyMgInput)).toBe(c.expected);
  });

  it.each(fixture.course_end.map((c) => [c.name, c] as const))('course end: %s', (_name, c) => {
    expect(courseEnd(c.input.issued_on, c.input.frequency as DoseFrequency, c.input.duration_days)).toBe(c.expected);
  });

  // Phase 1b (RX14): child dosing by weight.
  it.each(fixture.is_child.map((c) => [c.name, c] as const))('child: %s', (_name, c) => {
    expect(isChild(c.age_years)).toBe(c.expected);
  });

  it.each(fixture.default_mg_per_kg.map((c) => [c.name, c] as const))('starting mg/kg: %s', (_name, c) => {
    expect(defaultMgPerKg(c.input.limits as PaediatricLimits, c.input.frequency as DoseFrequency)).toBe(c.expected);
  });

  it.each(fixture.dose_from_weight.map((c) => [c.name, c] as const))('dose from weight: %s', (_name, c) => {
    expect(doseFromWeight(c.input as WeightDoseInput)).toEqual(c.expected);
  });
});
