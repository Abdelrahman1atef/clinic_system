/**
 * 079 WP-16 T099-03 (G57 G71, FR-059, INV-10): a quantity converted between the units an item is measured in - exactly, or not at all.
 *
 * Quantities are integers in thousandths of a unit (`quantity_milli`), the representation the stock book already uses, so nothing here touches a float. A
 * unit's ratio is an integer numerator over an integer denominator: one of that unit is `numerator / denominator` of the item's base unit. A conversion
 * multiplies and divides integers, and a result that would not come out whole is reported as impossible rather than rounded - a clinic learns that a single
 * tablet is not a fraction of a box the books can hold when it asks, not after a count has drifted.
 *
 * Pure functions: the caller decides what a refused conversion means (the catalogue answers with its own message key).
 */

export type UnitRatio = { numerator: bigint; denominator: bigint };

/** The base unit's own ratio: one of it is one of it. */
export const BASE_RATIO: UnitRatio = { numerator: 1n, denominator: 1n };

/** True when both sides are whole and positive - what a ratio has to be before any conversion through it can mean anything. */
export const isValidRatio = (ratio: UnitRatio): boolean => ratio.numerator > 0n && ratio.denominator > 0n;

/**
 * `quantityMilli` of `ratio`, counted in thousandths of the base unit - or null when the answer is not a whole thousandth.
 * 1 tablet at 1/10 of a strip is 100 milli-strips; 1 milli-tablet would be 0.1 milli-strip, and that is the refusal.
 */
export const toBaseMilli = (quantityMilli: bigint, ratio: UnitRatio): bigint | null => {
  const scaled = quantityMilli * ratio.numerator;
  return scaled % ratio.denominator === 0n ? scaled / ratio.denominator : null;
};

/** The same conversion the other way: thousandths of the base unit into thousandths of `ratio`, or null when it does not divide. */
export const fromBaseMilli = (baseMilli: bigint, ratio: UnitRatio): bigint | null => {
  const scaled = baseMilli * ratio.denominator;
  return scaled % ratio.numerator === 0n ? scaled / ratio.numerator : null;
};

/**
 * One quantity in one unit expressed in another, through the base unit both are measured against - or null when either leg would lose a thousandth.
 * Every unit of an item shares one base, so a conversion between two of them is always defined; the only reason to refuse is precision.
 */
export const convertMilli = (quantityMilli: bigint, from: UnitRatio, to: UnitRatio): bigint | null => {
  const base = toBaseMilli(quantityMilli, from);
  return base === null ? null : fromBaseMilli(base, to);
};
