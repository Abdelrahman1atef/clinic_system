import fixture from '../fixtures/dose-reference.json';
import { DOSE_FREQUENCIES, courseEnd, dailyMg, quantityFor, timesPerDay, type DailyMgInput, type DoseFrequency, type QuantityInput } from '../../src/shared/dose';

/** 053 (MVP v1.51 §28 RX6, RX9, SC-002): the dose arithmetic against its reference cases (the client mirror runs them too). */
describe('prescription dose arithmetic (shared/dose)', () => {
  it('knows how many doses a day each frequency is', () => {
    expect([...DOSE_FREQUENCIES].sort()).toEqual(Object.keys(fixture.times_per_day).sort());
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
});
