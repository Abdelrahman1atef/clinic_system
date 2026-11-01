import { minorDigits } from './currencyUnits';

/**
 * 022 research R14: one money formatter for every billing view — the organisation's currency and the interface language's
 * digits (Arabic-Indic in Arabic). Takes a number or a decimal string ("12.50"). 045 (MVP v1.43 §12 rule 36): with the
 * currency's own decimals — three for KWD / BHD / OMR / JOD, two for SAR and the others.
 */
export const formatMoney = (amount: number | string, currency: string, language: string): string => {
  const value = Number(amount);
  const locale = language === 'ar' ? 'ar-SA-u-nu-arab' : 'en-GB';
  const code = currency || 'SAR';
  const digits = minorDigits(code);
  return new Intl.NumberFormat(locale, { style: 'currency', currency: code, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(
    Number.isFinite(value) ? value : 0
  );
};

/** Walk 2026-11-01: the same number as `formatMoney`, without the currency (a table cell whose header says what it is) - one digit style per language. */
export const formatPlainAmount = (amount: number | string, currency: string, language: string): string => {
  const value = Number(amount);
  const digits = minorDigits(currency || 'SAR');
  return new Intl.NumberFormat(language === 'ar' ? 'ar-SA-u-nu-arab' : 'en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number.isFinite(value) ? value : 0);
};

/** A 2-decimal string without its sign ("-92.00" → "92.00"): a credit due is shown as a positive amount with its own label. */
export const magnitude = (amount: string): string => (amount.startsWith('-') ? amount.slice(1) : amount);
