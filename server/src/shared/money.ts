/** Spec research R7 — money stays plain JS numbers rounded to 2dp, serialised as `"350.00"` strings.
 * Shared by `encounter.service.ts` and `treatment-plan.service.ts` (both money conventions match 009). */

export const roundMoney = (n: number): number => Math.round(n * 100) / 100;

export const money = (x: number | string): string => Number(x).toFixed(2);
