/**
 * 032 (MVP v1.27 §25 rules B3, B13, B15; research R6): the money and period rules of subscriptions, as pure functions
 * on whole halalas (no floating-point rounding on money). Plan prices are VAT-exclusive; VAT is computed on a subtotal
 * and rounded half up; a yearly plan counts as one twelfth of its price per month.
 */
export type Cycle = 'monthly' | 'yearly';

export interface PlanPrices {
  price_monthly: number | string | { toString(): string };
  price_yearly: number | string | { toString(): string };
}

export interface Amount {
  subtotal: string;
  vat: string;
  total: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** "299.50" → 29950 (exact for two-decimal inputs). */
export const toHalalas = (value: number | string | { toString(): string }): number => {
  const [whole, fraction = ''] = String(value).trim().split('.');
  const sign = whole.startsWith('-') ? -1 : 1;
  const units = Math.abs(Number(whole)) * 100 + Number((fraction + '00').slice(0, 2));
  return sign * units;
};

export const fromHalalas = (halalas: number): string => {
  const sign = halalas < 0 ? '-' : '';
  const abs = Math.abs(halalas);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
};

/** `a × b ÷ c` rounded half up (non-negative inputs). */
const mulDivHalfUp = (a: number, b: number, c: number): number => Math.floor((a * b * 2 + c) / (2 * c));

/** VAT on a subtotal in halalas at `ratePercent`, half up (rule B15). */
export const vatOf = (subtotalHalalas: number, ratePercent: number): number => mulDivHalfUp(subtotalHalalas, ratePercent, 100);

export const withVat = (subtotalHalalas: number, ratePercent: number): Amount => {
  const vat = vatOf(subtotalHalalas, ratePercent);
  return { subtotal: fromHalalas(subtotalHalalas), vat: fromHalalas(vat), total: fromHalalas(subtotalHalalas + vat) };
};

/** The VAT-exclusive price of one period of `cycle`, in halalas. */
export const periodPrice = (plan: PlanPrices, cycle: Cycle): number => toHalalas(cycle === 'yearly' ? plan.price_yearly : plan.price_monthly);

/** The monthly-recurring amount (MRR contribution) of a plan on a cycle, in halalas — yearly ÷ 12, half up. */
export const monthlyEquivalent = (plan: PlanPrices, cycle: Cycle): number =>
  cycle === 'yearly' ? mulDivHalfUp(toHalalas(plan.price_yearly), 1, 12) : toHalalas(plan.price_monthly);

const daysInMonth = (year: number, month: number): number => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

/**
 * The end of a period that starts at `start` (rule B3): monthly = the same day next month, clamped to that month's last
 * day (31 January → 28/29 February); yearly = the same date next year (29 February → 28 February). Time of day kept.
 */
export const addPeriod = (start: Date, cycle: Cycle): Date => {
  const y = start.getUTCFullYear();
  const m = start.getUTCMonth();
  const d = start.getUTCDate();
  const [ty, tm] = cycle === 'yearly' ? [y + 1, m] : m === 11 ? [y + 1, 0] : [y, m + 1];
  const day = Math.min(d, daysInMonth(ty, tm));
  return new Date(Date.UTC(ty, tm, day, start.getUTCHours(), start.getUTCMinutes(), start.getUTCSeconds(), start.getUTCMilliseconds()));
};

export type ChangeKind = 'upgrade' | 'downgrade' | 'cycle' | 'none';

/**
 * What a plan / cycle choice is (rule B13): on the same cycle, `upgrade` when the new price is higher (applies now,
 * prorated) and `downgrade` otherwise (next renewal); any change of cycle — with or without a plan change — is `cycle`
 * (next renewal); `none` for the same plan and cycle.
 */
export const changeKind = (current: { plan_id: string; cycle: Cycle; plan: PlanPrices }, next: { plan_id: string; cycle: Cycle; plan: PlanPrices }): ChangeKind => {
  if (current.plan_id === next.plan_id && current.cycle === next.cycle) return 'none';
  if (current.cycle !== next.cycle) return 'cycle';
  return periodPrice(next.plan, next.cycle) > periodPrice(current.plan, current.cycle) ? 'upgrade' : 'downgrade';
};

/** Whole days left in a period at `now` (a started day counts), never below 0 nor above the period's days. */
export const daysLeft = (periodStart: Date, periodEnd: Date, now: Date): { left: number; total: number } => {
  const total = Math.max(1, Math.round((periodEnd.getTime() - periodStart.getTime()) / DAY_MS));
  const left = Math.min(total, Math.max(0, Math.ceil((periodEnd.getTime() - now.getTime()) / DAY_MS)));
  return { left, total };
};

/**
 * The VAT-exclusive charge of an upgrade (rule B13): (new period price − old period price) × days left ÷ days in the
 * period, half up; 0 when nothing is left or the new price is not higher. Both prices are of the current cycle.
 */
export const prorationSubtotal = (oldPeriodPrice: number, newPeriodPrice: number, periodStart: Date, periodEnd: Date, now: Date): number => {
  const diff = newPeriodPrice - oldPeriodPrice;
  if (diff <= 0) return 0;
  const { left, total } = daysLeft(periodStart, periodEnd, now);
  return left === 0 ? 0 : mulDivHalfUp(diff, left, total);
};
