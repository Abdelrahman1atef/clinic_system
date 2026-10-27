/**
 * Client mirror of `server/src/shared/currency-units.ts`, line by line (the server is the source of truth).
 * 045 (MVP v1.43 §12 rule 36; audit 2026-10-25 FIN-04): a clinic's money carries its currency's minor digits — three for
 * KWD, BHD, OMR and JOD (fils / baisa), two for SAR, AED, QAR and EGP, the CLDR default (clamped 0–3) for any other ISO
 * code. Both are checked against the shared fixture `currency-units.json`.
 */

/** The operating countries' currencies, fixed here so server and browser agree. */
const KNOWN_DIGITS: Readonly<Record<string, number>> = { SAR: 2, AED: 2, QAR: 2, EGP: 2, KWD: 3, BHD: 3, OMR: 3, JOD: 3 };

/** The minor digits of `currency` (case-insensitive); 2 for an empty or unknown code. */
export const minorDigits = (currency: string | null | undefined): number => {
  const code = (currency ?? '').trim().toUpperCase();
  if (!code) return 2;
  if (code in KNOWN_DIGITS) return KNOWN_DIGITS[code];
  try {
    const digits = new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2;
    return Math.min(3, Math.max(0, digits));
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

/** The `step` of a money input: the currency's smallest unit ("0.01", "0.001", "1"). Client only. */
export const moneyStep = (currency: string | null | undefined): string => {
  const digits = minorDigits(currency);
  return digits === 0 ? '1' : (10 ** -digits).toFixed(digits);
};
