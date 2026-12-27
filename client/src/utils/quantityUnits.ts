/**
 * 079/#927: a stock quantity in the units it is stored in, and the same quantity as a person reads it.
 *
 * Quantities are stored in thousandths (`quantity_milli`) because a clinic issues part of a box - 0.5 ml of anaesthetic,
 * a third of a tube. That is the storage unit and it stays that way; what changes is that the interface stops asking for
 * it. The operator types 10 and the screen prints 10, and `toMilli` / `fromMilli` are the only two places the thousandth
 * is applied. Mirrors `currencyUnits.ts`, which does the same for money.
 */

/** Decimals a quantity holds: thousandths, and nothing finer. */
export const QUANTITY_DIGITS = 3;

/** A decimal quantity ("10", "0.125") in integer thousandths. */
export const toMilli = (value: number | string): number => Math.round(Number(value) * 10 ** QUANTITY_DIGITS);

/** Integer thousandths written with exactly `digits` decimals ("10.000", "0.125"). */
export const fromMilli = (milli: number | string, digits: number = QUANTITY_DIGITS): string =>
  (Number(milli) / 10 ** QUANTITY_DIGITS).toFixed(digits);

/**
 * Thousandths as the operator reads them: at most three decimals, trailing zeros dropped, in the interface language's
 * digits - "10", "2.5", "0.125". A table of balances is read, not copied, so 10.000 would be noise.
 */
export const formatQuantity = (milli: number | string, language: string): string => {
  const value = Number(milli) / 10 ** QUANTITY_DIGITS;
  return new Intl.NumberFormat(language === 'ar' ? 'ar-SA-u-nu-arab' : 'en-GB', { maximumFractionDigits: QUANTITY_DIGITS }).format(
    Number.isFinite(value) ? value : 0
  );
};

/** The value of a receipt line in minor units, as the server computes it: `(quantity x unit cost + 500) / 1000`, rounded half up. */
export const lineValueMinor = (quantityMilli: number | string, unitCostMinor: number | string): number =>
  Math.floor((Number(quantityMilli) * Number(unitCostMinor) + 500) / 1000);
