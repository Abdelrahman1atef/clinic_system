import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import fixture from '../fixtures/currency-units.json';
import { fromMinor, hasAtMostDigits, minorDigits, moneyStep, plainAmount, toMinor, zeroAmount } from '../../utils/currencyUnits';

const SERVER_FIXTURE = path.resolve(__dirname, '../../../../server/tests/fixtures/currency-units.json');

/** 045 (MVP v1.43 §12 rule 36, audit FIN-04): the client mirror of `server/src/shared/currency-units.ts` on the shared fixture. */
describe('currency units (client mirror)', () => {
  it.skipIf(!fs.existsSync(SERVER_FIXTURE))('keeps an identical copy of the server fixture', () => {
    expect(fs.readFileSync(path.resolve(__dirname, '../fixtures/currency-units.json'), 'utf8')).toBe(fs.readFileSync(SERVER_FIXTURE, 'utf8'));
  });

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

  it('gives a money input its smallest step and a zero in the currency digits', () => {
    expect(moneyStep('SAR')).toBe('0.01');
    expect(moneyStep('KWD')).toBe('0.001');
    expect(moneyStep('JPY')).toBe('0.01');
    expect(zeroAmount(3)).toBe('0.000');
  });

  it('sends a typed amount as its plain value (trailing zeros and a bare point dropped, nothing rounded)', () => {
    expect(plainAmount('12.500')).toBe('12.5');
    expect(plainAmount('.5')).toBe('0.5');
    expect(plainAmount('12.345')).toBe('12.345');
    expect(plainAmount(' 100 ')).toBe('100');
    expect(plainAmount('')).toBe('');
    expect(plainAmount('abc')).toBe('abc');
  });
});
