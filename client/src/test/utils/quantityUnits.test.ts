import { describe, it, expect } from 'vitest';
import { QUANTITY_DIGITS, formatQuantity, fromMilli, lineValueMinor, toMilli } from '../../utils/quantityUnits';

/**
 * 079/#927: the quantity a person reads and the thousandths the database keeps.
 *
 * The read-only inventory page already divided by a thousand on the way out; the forms did not, so the same stock showed as
 * 10 in one place and 10000 in another and the operator had to be told which was true. These cases pin the two directions
 * and the arithmetic the server applies to a receipt line.
 */
describe('stock quantities', () => {
  it('is a thousandth, and three decimals is the finest it goes', () => {
    expect(QUANTITY_DIGITS).toBe(3);
    expect(toMilli('10')).toBe(10000);
    expect(toMilli('0.125')).toBe(125);
    expect(toMilli(2.5)).toBe(2500);
    expect(fromMilli(10000)).toBe('10.000');
    expect(fromMilli('125')).toBe('0.125');
  });

  it('prints a quantity the way a person reads it, without trailing zeros, in the interface digits', () => {
    expect(formatQuantity('10000', 'en')).toBe('10');
    expect(formatQuantity('2500', 'en')).toBe('2.5');
    expect(formatQuantity('125', 'en')).toBe('0.125');
    expect(formatQuantity('10000', 'ar')).toBe('١٠');
    expect(formatQuantity('1250', 'ar')).toBe('١٫٢٥');
  });

  it('values a receipt line the way the server does, rounded half up', () => {
    // 10 boxes at 85.50: 10000 x 8550 / 1000 = 85500 minor units.
    expect(lineValueMinor(10000, 8550)).toBe(85500);
    // A third of a box at 10.00: 333 x 1000 / 1000 = 333, and the half unit rounds up rather than truncating.
    expect(lineValueMinor(333, 1000)).toBe(333);
    expect(lineValueMinor(1500, 1)).toBe(2);
  });
});
