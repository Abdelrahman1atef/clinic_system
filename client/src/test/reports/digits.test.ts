import { describe, expect, it } from 'vitest';
import { ident, localDigits } from '../../reports/digits';

/**
 * 062 FR-003: Arabic documents print the numbers they know are numbers in Arabic-Indic digits; nothing is converted by guessing from its shape, a string with a Latin letter is
 * never touched, and an identifier set in an Arabic line is wrapped in left-to-right marks (never the isolate characters, which Cairo has no glyph for).
 */
describe('localDigits (opt-in, per field)', () => {
  it('leaves English documents alone', () => {
    expect(localDigits('2', false)).toBe('2');
    expect(localDigits('10:15 AM', false)).toBe('10:15 AM');
  });

  it('turns a number, a percentage, a time and a decimal into Arabic-Indic digits with the Arabic decimal mark', () => {
    expect(localDigits('2', true)).toBe('٢');
    expect(localDigits('10:15 ص', true)).toBe('١٠:١٥ ص');
    expect(localDigits('15.00', true)).toBe('١٥٫٠٠');
    expect(localDigits('1.1', true)).toBe('١٫١');
  });

  it('a string with any Latin letter stays whole: a dose, a drug, an invoice number, a licence', () => {
    for (const text of ['Amoxicillin 500 mg', 'Amoxicillin 500 mg · 3 times a day', 'INV-2026-00042', 'LIC-77', 'Room 2', 'كبسولة 500 mg']) expect(localDigits(text, true)).toBe(text);
  });
});

describe('ident', () => {
  it('wraps an identifier in left-to-right marks in an Arabic line, and leaves English as it is', () => {
    expect(ident('+966 50 123 4567', true)).toBe('‎+966 50 123 4567‎');
    expect(ident('20260001', true)).toBe('‎20260001‎');
    expect(ident('20260001', false)).toBe('20260001');
    expect(ident('', true)).toBe('');
  });

  it('never uses the isolate characters', () => {
    expect(ident('16', true)).not.toMatch(/[⁦-⁩]/);
  });
});
