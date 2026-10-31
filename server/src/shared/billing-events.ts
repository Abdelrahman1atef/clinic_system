import { logger } from '../config/logger';

/**
 * 060 (MVP v1.60 §12 rule 40, §13 rule 23): a seam between the billing / appointment code and the notification module, so the
 * desk hears of a bill without either importing the other (the same shape as `appointment-events.ts`). The emitter calls
 * `emitBillEvent` after its own transaction has committed; a listener never fails or slows the request — its errors are logged
 * and swallowed. Listeners register by a side-effect import in their `*.routes.ts`.
 */

export type BillEventKind = 'bill_sent' | 'visit_closed_due' | 'arrived_owing';

export interface BillEvent {
  kind: BillEventKind;
  organization_id: string;
  branch_id: string;
  patient_id: string;
  /** The invoice the desk collects on (`arrived_owing`: none — the patient owes on earlier invoices). */
  invoice_id: string | null;
  /** The visit's appointment (`arrived_owing`: the arrival that raised it) — part of the dedup key. */
  appointment_id: string | null;
  /** The doctor of the visit, when there is one. */
  provider_id: string | null;
  /** What the patient owes, as text in the clinic's currency digits. */
  amount: string;
  currency: string;
  /** The invoice number once issued (a draft has none). */
  invoice_number: string | null;
}

export type BillListener = (event: BillEvent) => void | Promise<void>;

const listeners: BillListener[] = [];
const inFlight = new Set<Promise<void>>();

/** Adds a listener (once); returns a function that removes it. */
export const registerBillListener = (listener: BillListener): (() => void) => {
  if (!listeners.includes(listener)) listeners.push(listener);
  return () => {
    const index = listeners.indexOf(listener);
    if (index >= 0) listeners.splice(index, 1);
  };
};

const runListeners = async (event: BillEvent): Promise<void> => {
  for (const listener of [...listeners]) {
    try {
      await listener(event);
    } catch (err) {
      logger.error('Bill event listener failed', { kind: event.kind, invoice_id: event.invoice_id, error: (err as Error).message });
    }
  }
};

/** Runs every listener in order; never rejects. Request paths use `void emitBillEvent(…)`. */
export const emitBillEvent = (event: BillEvent): Promise<void> => {
  const run = runListeners(event);
  inFlight.add(run);
  void run.finally(() => inFlight.delete(run));
  return run;
};

/** Tests: waits for every emission still running. */
export const settleBillEvents = async (): Promise<void> => {
  while (inFlight.size > 0) await Promise.allSettled([...inFlight]);
};

/** 060: a patient arrives (check-in, early check-in, walk-in). */
export interface ArrivalInfo {
  organization_id: string;
  branch_id: string;
  patient_id: string;
  appointment_id: string;
  provider_id: string | null;
}

type OwingLookup = (arrival: ArrivalInfo) => Promise<{ amount: string; currency: string } | null>;

let owingLookup: OwingLookup | null = null;

/** Billing registers how to read what a patient owes on invoices other than the arrival's own (a CLI without billing: none). */
export const registerOwingLookup = (lookup: OwingLookup): void => {
  owingLookup = lookup;
};

/**
 * Called by the appointment module after an arrival is saved: when the patient owes from earlier invoices, the desk is told
 * (`arrived_owing`). Never fails or slows the request.
 */
export const announceArrival = (arrival: ArrivalInfo): void => {
  if (!owingLookup) return;
  const run = (async () => {
    try {
      const owing = await owingLookup!(arrival);
      if (!owing) return;
      await emitBillEvent({ kind: 'arrived_owing', ...arrival, invoice_id: null, amount: owing.amount, currency: owing.currency, invoice_number: null });
    } catch (err) {
      logger.error('Arrival bill check failed', { appointment_id: arrival.appointment_id, error: (err as Error).message });
    }
  })();
  inFlight.add(run);
  void run.finally(() => inFlight.delete(run));
};
