import type { CountState } from './cash-count.constants';

/**
 * v1.63.13 (MVP §12 rule 47): the pure rules of a cash count - no database, no request. Who may review is ONE function
 * (`mayReview`): the owner's call on it changes only that function and its test.
 */

export interface CountFigures {
  baseline: boolean;
  /** Minor units of the clinic's currency. */
  opening: number;
  received: number;
  refunded: number;
  /** Net cash handed out of the drawer since its last opening count. */
  custodyOutflow?: number;
  counted: number;
  handedOver: number;
}

/** Opening + cash received - cash refunded. May be negative: a refund of another person's payment lowers the refunder's custody. */
export const expectedOf = (opening: number, received: number, refunded: number, custodyOutflow = 0): number => opening + received - refunded - custodyOutflow;

/** The float is what stays in the drawer after the hand-over; it is the next count's opening. */
export const floatOf = (counted: number, handedOver: number): number => counted - handedOver;

/** `counted - expected` (negative = shortage, positive = surplus, zero = balanced); a baseline compares nothing. */
export const differenceOf = (f: CountFigures): number | null => (f.baseline ? null : f.counted - expectedOf(f.opening, f.received, f.refunded, f.custodyOutflow));

export interface StateInput {
  is_baseline: boolean;
  voided_at: Date | null;
  resolution: string | null;
  /** Minor units, or null for a baseline. */
  difference_units: number | null;
}

/** The count's state: voided wins; a baseline and a balanced count are final; a difference is open until reviewed. */
export const stateOf = (c: StateInput): CountState => {
  if (c.voided_at) return 'voided';
  if (c.is_baseline) return 'baseline';
  if (c.difference_units === 0) return 'balanced';
  return c.resolution ? 'reviewed' : 'open';
};

/**
 * Who may count a cashier's cash: never the cashier themselves - the person holding the cash is not the only one checking it - EXCEPT the Owner (a clinic with an Owner and no
 * Accountant would otherwise never be counted by anyone). The owner's decision of 2026-11-06; with `mayReview`, the only places that decide who counts and who reviews.
 */
export const mayCount = (counter: { id: string; roles: readonly string[] }, cashierId: string): boolean => counter.roles.includes('owner') || counter.id !== cashierId;

/**
 * Who may review a count: never the cashier it is recorded against and never the one who counted - EXCEPT the Owner, who may review any
 * count (a small clinic with an Owner and a receptionist and no Admin would otherwise never be able to close a difference).
 * The owner's decision of 2026-11-06; the only place that decides it.
 */
export const mayReview = (reviewer: { id: string; roles: readonly string[] }, count: { cashier_id: string; counted_by: string }): boolean =>
  reviewer.roles.includes('owner') || (reviewer.id !== count.cashier_id && reviewer.id !== count.counted_by);
