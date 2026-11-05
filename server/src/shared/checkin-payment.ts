/**
 * 039 (MVP v1.35 §8 rule 22, §12 rule 33): a seam between the appointment's check-in and billing — whether the consultation
 * must be paid before the patient waits for the doctor — without the appointment module importing billing (billing already
 * imports the appointment module, through the visit category). Billing registers its answer on import
 * (`invoice.hooks.ts`, loaded with the invoice routes); with nothing registered (a command-line tool that loads no billing)
 * nothing is due and a check-in goes straight to the waiting room.
 */
import type { Prisma } from '@prisma/client';

/** What billing needs of the appointment being checked in. */
export interface CheckInPaymentQuery {
  /** Audit AUD-14 / TEN-04: the check-in's own transaction - every read the gate makes goes through it, never a second pooled connection. */
  tx?: Prisma.TransactionClient;
  appointment_id: string;
  organization_id: string;
  /** The person checking the patient in (the visit category is read as them, with the full scope). */
  actor: { id: string; organization_id: string; branch_id: string };
  /** 046 (MVP v1.44 §8 rule 28): an arrival on another day pays first whatever the clinic's setting. */
  force?: boolean;
  /** 054 (MVP v1.54 §9 rule 23): the category the arrival being decided fixes — the fee is read for it (nothing is stamped yet). */
  category?: 'new_consultation' | 'follow_up' | 'treatment_session' | 'pending_classification';
}

/** True while the consultation is due: the clinic requires it, the fee is above 0 and the check-in invoice does not satisfy the rule. */
export type CheckInPaymentGate = (query: CheckInPaymentQuery) => Promise<boolean>;

let gate: CheckInPaymentGate | null = null;

/** Billing's answer (one registration; registering again replaces it — tests may swap it). */
export const registerCheckInPaymentGate = (next: CheckInPaymentGate) => {
  gate = next;
};

export const checkInPaymentDue = (query: CheckInPaymentQuery): Promise<boolean> => (gate ? gate(query) : Promise.resolve(false));

/**
 * Owner 2026-10-23 (MVP v1.37 §8 rule 22): a doctor's walk-in visit (no appointment) skips the desk, so while the clinic
 * collects first and today's consultation of this patient with this provider costs something, it must go through the
 * walk-in check-in instead. Billing registers the answer (`invoice.hooks.ts`); with nothing registered nothing is due.
 */
export interface WalkInVisitQuery {
  patient_id: string;
  provider_id: string;
  actor: { id: string; organization_id: string; branch_id: string };
}

export type WalkInVisitGate = (query: WalkInVisitQuery) => Promise<boolean>;

let walkInGate: WalkInVisitGate | null = null;

export const registerWalkInVisitGate = (next: WalkInVisitGate) => {
  walkInGate = next;
};

export const walkInVisitPaymentDue = (query: WalkInVisitQuery): Promise<boolean> => (walkInGate ? walkInGate(query) : Promise.resolve(false));

/**
 * 049 (MVP v1.47 §8 rule 23, §5 SR5 a): the desk's walk-in check-in asks billing before its appointment is made — a consultation
 * fee never chosen while the clinic collects first is refused there (`setup_required`), so no walk-in appointment is left behind.
 * The gates above refuse the same way at check-in and at a doctor's walk-in visit. Billing registers it (`invoice.hooks.ts`);
 * with nothing registered nothing is refused.
 */
export type WalkInFeeCheck = (query: WalkInVisitQuery) => Promise<void>;

let walkInFeeCheck: WalkInFeeCheck | null = null;

export const registerWalkInFeeCheck = (next: WalkInFeeCheck) => {
  walkInFeeCheck = next;
};

export const assertWalkInFeeSet = (query: WalkInVisitQuery): Promise<void> => (walkInFeeCheck ? walkInFeeCheck(query) : Promise.resolve());
