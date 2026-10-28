import fixture from '../fixtures/currency-units.json';
import { fromMinor, hasAtMostDigits, minorDigits, toMinor, zeroAmount } from '../../src/shared/currency-units';

/** 045 (MVP v1.43 §12 rule 36, audit FIN-04): the currency's minor digits and the minor-unit conversions (the client mirror runs the same cases). */
describe('currency units', () => {
  it.each(fixture.minorDigits)('minorDigits: $currency', (c) => {
    expect(minorDigits(c.currency)).toBe(c.expected);
  });

  it.each(fixture.toMinor)('toMinor: $value at $digits', (c) => {
    expect(toMinor(c.value, c.digits)).toBe(c.expected);
  });

  it.each(fixture.fromMinor)('fromMinor: $minor at $digits', (c) => {
    expect(fromMinor(c.minor, c.digits)).toBe(c.expected);
  });

  it.each(fixture.hasAtMostDigits)('hasAtMostDigits: $value at $digits', (c) => {
    expect(hasAtMostDigits(c.value, c.digits)).toBe(c.expected);
  });

  it('writes a zero in the currency digits', () => {
    expect(zeroAmount(2)).toBe('0.00');
    expect(zeroAmount(3)).toBe('0.000');
  });
});
