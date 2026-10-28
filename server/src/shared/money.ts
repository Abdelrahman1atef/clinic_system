import { clinicDigits } from './currency-context';
import { formatAmount, fromMinor, toMinor } from './currency-units';

/** Spec research R7 — money stays plain JS numbers rounded to the clinic currency's digits, serialised as strings
 * (`"350.00"`, or `"350.000"` in a three-decimal currency — 045, MVP v1.43 §12 rule 36).
 * Shared by `encounter.service.ts` and `treatment-plan.service.ts` (both money conventions match 009). */

export const roundMoney = (n: number): number => {
  const digits = clinicDigits();
  return Number(fromMinor(toMinor(n, digits), digits));
};

export const money = (x: number | string): string => formatAmount(x, clinicDigits());
