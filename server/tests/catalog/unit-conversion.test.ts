import { BASE_RATIO, convertMilli, fromBaseMilli, isValidRatio, toBaseMilli } from '../../src/shared/unit-conversion';

/**
 * 079 WP-16 T099-03 (INV-10): the precision boundary of a unit conversion, proven on the arithmetic itself.
 *
 * The rule these cases hold: a conversion answers with a whole number of thousandths or it answers with nothing - it never rounds, and it never goes through
 * a float, where a large ratio would quietly lose its last digits. Each case below picks the quantity that would expose a rounding implementation: the one
 * that is exactly representable and its neighbour that is not.
 */

const strip = { numerator: 10n, denominator: 1n }; // one strip is 10 tablets, the item's base unit
const tablet = BASE_RATIO;

describe('a unit conversion is exact or refused (T099-03)', () => {
  it('converts a whole number of strips into tablets, and back', () => {
    expect(toBaseMilli(2000n, strip)).toBe(20000n); // 2.000 strips = 20.000 tablets
    expect(fromBaseMilli(20000n, strip)).toBe(2000n); // and back, to the thousandth
    expect(convertMilli(2000n, strip, tablet)).toBe(20000n);
    expect(convertMilli(20000n, tablet, strip)).toBe(2000n);
  });

  it('holds the boundary: a thousandth of a tablet is not a whole thousandth of a strip', () => {
    // 1.000 tablets is 0.100 strips - exact, and the quantity just below it is not.
    expect(convertMilli(1000n, tablet, strip)).toBe(100n);
    expect(convertMilli(1n, tablet, strip)).toBeNull();
    // The same boundary from the other side: a tenth of a strip is 1 tablet, a thousandth of a strip is not a whole thousandth of a tablet.
    expect(convertMilli(100n, strip, tablet)).toBe(1000n);
  });

  it('converts through a ratio with a denominator, and refuses the quantity that would leave a remainder', () => {
    // An item counted in strips, with a tablet as the smaller unit: one tablet is a tenth of a strip.
    const tabletOfStrip = { numerator: 1n, denominator: 10n };
    expect(toBaseMilli(1000n, tabletOfStrip)).toBe(100n); // 1.000 tablets = 0.100 strips
    expect(toBaseMilli(2500n, tabletOfStrip)).toBe(250n); // 2.500 tablets = 0.250 strips
    expect(toBaseMilli(1n, tabletOfStrip)).toBeNull(); // 0.001 tablets has no whole thousandth of a strip
    expect(convertMilli(2500n, tabletOfStrip, BASE_RATIO)).toBe(250n);
  });

  it('stays exact on a ratio large enough that a float would lose the last digits', () => {
    const pallet = { numerator: 9007199254740993n, denominator: 1n }; // 2^53 + 1: the first integer a double cannot hold
    expect(toBaseMilli(1000n, pallet)).toBe(9007199254740993000n);
    expect(fromBaseMilli(9007199254740993000n, pallet)).toBe(1000n);
  });

  it('calls a ratio with a zero or negative side invalid rather than dividing by it', () => {
    expect(isValidRatio({ numerator: 0n, denominator: 1n })).toBe(false);
    expect(isValidRatio({ numerator: 1n, denominator: 0n })).toBe(false);
    expect(isValidRatio({ numerator: -1n, denominator: 2n })).toBe(false);
    expect(isValidRatio(strip)).toBe(true);
  });
});
