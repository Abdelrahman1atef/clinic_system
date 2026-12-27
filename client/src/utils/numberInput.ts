/**
 * 079/#927: the one place a number a person typed becomes a number the database can hold.
 *
 * The stock forms used to ask for the stored unit itself - a quantity in thousandths and money in minor units - so an
 * operator typing 10 boxes stored 0.01 of a box, and one typing 85.50 was refused by the integer validator. Both are the
 * same defect: the storage representation reached the interface. This parses what a person writes (Arabic-Indic digits,
 * a decimal separator, a thousands separator), refuses a number the field cannot hold instead of rounding it quietly,
 * and leaves the conversion to the caller - `toMilli` for a quantity, `toMinor` for money.
 *
 * Nothing here formats. Formatting lives in `quantityUnits.ts` and `money.ts`, so entry and display cross the storage
 * boundary in one direction each and cannot drift apart again.
 */

const ARABIC_INDIC = /[\u0660-\u0669]/g;
const EXTENDED_ARABIC_INDIC = /[\u06F0-\u06F9]/g;
const ARABIC_DECIMAL_SEPARATOR = /\u066B/g;
/** Grouping a person may type or paste: an Arabic thousands separator, a comma, a space or a non-breaking space. */
const GROUP_SEPARATORS = /[\s\u00A0\u066C,]/g;

/** ٠-٩ and ۰-۹ to 0-9, and the Arabic decimal separator to a full stop. */
export const normalizeDigits = (input: string): string =>
  input
    .replace(ARABIC_INDIC, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(EXTENDED_ARABIC_INDIC, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(ARABIC_DECIMAL_SEPARATOR, '.');

export type DecimalParse =
  | { ok: true; value: string }
  /** `empty`: nothing typed. `not_a_number`: anything that is not a plain non-negative decimal. `too_precise`: more decimals than the field holds. */
  | { ok: false; code: 'empty' | 'not_a_number' | 'too_precise' | 'zero' };

/**
 * A typed non-negative decimal as a plain string ("10", "85.5", "0.125"), or the reason it is not one.
 *
 * `digits` is how many decimals the target field holds: 3 for a stock quantity, the clinic currency's digits for money.
 * A number with more decimals than that is refused rather than rounded - the operator is told what the field accepts,
 * because a silent rounding here is a stock count that is wrong by an amount nobody can see.
 */
export const parseDecimal = (input: string, digits: number): DecimalParse => {
  const text = normalizeDigits(input).replace(GROUP_SEPARATORS, '').trim();
  if (text === '') return { ok: false, code: 'empty' };
  const match = /^(\d+)?(?:\.(\d*))?$/.exec(text);
  if (!match || (match[1] === undefined && !match[2])) return { ok: false, code: 'not_a_number' };
  const fraction = match[2] ?? '';
  if (fraction.length > digits) return { ok: false, code: 'too_precise' };
  const whole = match[1] ?? '0';
  return { ok: true, value: fraction ? `${whole}.${fraction}` : whole };
};

/**
 * The same parse, for a field where zero is not a value: a payment of nothing, a receipt of nothing, an issue of nothing.
 *
 * The server refuses these (`integerString(..., true)` on a payment amount, `quantity <= 0n` on a movement), and a button
 * that stays enabled for a number the server will reject hands the operator a 422 to read instead of a control that was
 * never available. Zero is the specific case that gets through `parseDecimal` and should not get through this.
 */
export const parsePositiveDecimal = (input: string, digits: number): DecimalParse => {
  const parsed = parseDecimal(input, digits);
  if (!parsed.ok) return parsed;
  return Number(parsed.value) > 0 ? parsed : { ok: false, code: 'zero' };
};
