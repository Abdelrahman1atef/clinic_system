/**
 * 045 (MVP v1.43 §12 rule 36; audit 2026-10-25 FIN-04): a clinic's money carries its currency's minor digits — three for
 * KWD, BHD, OMR and JOD (fils / baisa), two for SAR, AED, QAR and EGP, the CLDR default for any other ISO code, clamped to
 * 2–3 (a currency with fewer, e.g. JPY, keeps two: no clinic loses decimals it stored before 045). Amounts are computed in the currency's own minor units (×10^digits) and written back with exactly its digits.
 * Pure functions; the client mirrors this file in `client/src/utils/currencyUnits.ts`, both checked against
 * `tests/fixtures/currency-units.json`.
 */

/** The operating countries' currencies (`shared/operating-countries.ts`), fixed here so server and browser agree. */
const KNOWN_DIGITS: Readonly<Record<string, number>> = { SAR: 2, AED: 2, QAR: 2, EGP: 2, KWD: 3, BHD: 3, OMR: 3, JOD: 3 };

/** The minor digits of `currency` (case-insensitive); 2 for an empty or unknown code. */
export const minorDigits = (currency: string | null | undefined): number => {
  const code = (currency ?? '').trim().toUpperCase();
  if (!code) return 2;
  if (code in KNOWN_DIGITS) return KNOWN_DIGITS[code];
  try {
    const digits = new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2;
    return Math.min(3, Math.max(2, digits));
  } catch {
    return 2;
  }
};

/** A decimal amount (number or "12.345") in integer minor units of a currency with `digits`. */
export const toMinor = (value: number | string, digits: number): number => Math.round(Number(value) * 10 ** digits);

/** Integer minor units written with exactly `digits` decimals ("12.345", "12.50", "7"). */
export const fromMinor = (minor: number, digits: number): string => (minor / 10 ** digits).toFixed(digits);

/** Zero written in the currency's digits ("0.00", "0.000"). */
export const zeroAmount = (digits: number): string => (0).toFixed(digits);

/** A non-negative decimal with at most `digits` decimals — what a money input of that currency may carry. */
export const hasAtMostDigits = (value: number | string, digits: number): boolean =>
  new RegExp(digits > 0 ? `^\\d+(\\.\\d{1,${digits}})?$` : '^\\d+$').test(String(value).trim());

/** An amount (number or decimal string) rounded half-up to the currency's digits and written with them. */
export const formatAmount = (value: number | string, digits: number): string => fromMinor(toMinor(value, digits), digits);
