/**
 * Owner 2026-10-23 (MVP v1.37 §12 rule 34): every ISO 4217 currency the runtime knows — what a clinic may choose as its
 * currency (Billing settings). The list comes from the platform's Intl data, so it needs no table to maintain.
 */
export const CURRENCY_CODES: readonly string[] = Intl.supportedValuesOf('currency');

const KNOWN = new Set(CURRENCY_CODES);

/** `egp` → `EGP` when it is a known ISO 4217 code, else null. */
export const currencyCode = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return KNOWN.has(code) ? code : null;
};
