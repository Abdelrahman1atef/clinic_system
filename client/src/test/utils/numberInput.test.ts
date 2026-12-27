import { describe, it, expect } from 'vitest';
import { normalizeDigits, parseDecimal } from '../../utils/numberInput';

/**
 * 079/#927: what a person types on the stock forms, and what the field refuses.
 *
 * These cases are the defect itself. Before this file, the receive form sent the typed text straight into `quantity_milli`,
 * so "10" was ten thousandths of a box and "85.50" was refused by the integer validator on the server. The cases below are
 * the two ways that goes wrong, plus the input styles the clinic actually uses: Arabic-Indic digits, a comma as a
 * thousands separator, and a decimal separator that is not a full stop.
 */
describe('typed numbers', () => {
  it('reads the digits of both Arabic keyboards and a comma or Arabic decimal separator', () => {
    expect(normalizeDigits('١٢٣')).toBe('123');
    expect(normalizeDigits('۱۲۳')).toBe('123');
    expect(normalizeDigits('١٢٫٥')).toBe('12.5');
    expect(parseDecimal('١٠', 3)).toEqual({ ok: true, value: '10' });
    expect(parseDecimal('٨٥٫٥٠', 2)).toEqual({ ok: true, value: '85.50' });
  });

  it('drops a thousands separator a person typed or pasted, in either digit set', () => {
    expect(parseDecimal('1,200', 3)).toEqual({ ok: true, value: '1200' });
    expect(parseDecimal('١٬٢٠٠', 3)).toEqual({ ok: true, value: '1200' });
    expect(parseDecimal('1 200', 3)).toEqual({ ok: true, value: '1200' });
  });

  it('accepts a whole number, a bare point and trailing zeros, and normalises them', () => {
    expect(parseDecimal('10', 3)).toEqual({ ok: true, value: '10' });
    expect(parseDecimal('85.5', 2)).toEqual({ ok: true, value: '85.5' });
    expect(parseDecimal('85.50', 2)).toEqual({ ok: true, value: '85.50' });
    expect(parseDecimal('.5', 3)).toEqual({ ok: true, value: '0.5' });
    expect(parseDecimal('5.', 3)).toEqual({ ok: true, value: '5' });
  });

  it('refuses more decimals than the field holds rather than rounding them away', () => {
    expect(parseDecimal('0.125', 3)).toEqual({ ok: true, value: '0.125' });
    expect(parseDecimal('0.1255', 3)).toEqual({ ok: false, code: 'too_precise' });
    expect(parseDecimal('85.505', 2)).toEqual({ ok: false, code: 'too_precise' });
  });

  it('refuses what is not a plain non-negative decimal, and says which kind of refusal it is', () => {
    expect(parseDecimal('', 3)).toEqual({ ok: false, code: 'empty' });
    expect(parseDecimal('   ', 3)).toEqual({ ok: false, code: 'empty' });
    expect(parseDecimal('.', 3)).toEqual({ ok: false, code: 'not_a_number' });
    expect(parseDecimal('abc', 3)).toEqual({ ok: false, code: 'not_a_number' });
    expect(parseDecimal('-5', 3)).toEqual({ ok: false, code: 'not_a_number' });
    expect(parseDecimal('1.2.3', 3)).toEqual({ ok: false, code: 'not_a_number' });
  });
});
