/**
 * 022 research R14: one money formatter for every billing view — two decimals, the organisation's currency and the
 * interface language's digits (Arabic-Indic in Arabic). Takes a number or a decimal string ("12.50").
 */
export const formatMoney = (amount: number | string, currency: string, language: string): string => {
  const value = Number(amount);
  const locale = language === 'ar' ? 'ar-SA-u-nu-arab' : 'en-GB';
  return new Intl.NumberFormat(locale, { style: 'currency', currency: currency || 'SAR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    Number.isFinite(value) ? value : 0
  );
};

/** A 2-decimal string without its sign ("-92.00" → "92.00"): a credit due is shown as a positive amount with its own label. */
export const magnitude = (amount: string): string => (amount.startsWith('-') ? amount.slice(1) : amount);
