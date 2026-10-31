/**
 * 054 (MVP v1.54 §8 rule 18, §9 rule 23): a seam between an appointment's arrival and the visit-category rule — the category is
 * fixed in the arrival's own write without the appointment module importing the encounter module (the same shape as
 * `checkin-payment.ts`). The encounter module registers the decision on import (`encounter.arrival.ts`); with nothing registered
 * (a command-line tool that loads no encounters) an arrival fixes nothing and the old per-visit rule applies.
 */
import type { Prisma } from '@prisma/client';
import type { ArrivalCategoryResult, VisitCategory } from './visit-category';

export interface ArrivalSubject {
  organization_id: string;
  appointment: { id: string; patient_id: string; provider_id: string; /** 056: the open treatment plan it is a session of. */ treatment_plan_id?: string | null };
  /** The local day of the arrival (`YYYY-MM-DD`). */
  day: string;
}

/** What the arrival writes on its appointment (and what billing's gate is told while the arrival is being decided). */
export interface ArrivalDecision extends ArrivalCategoryResult {
  stamp: { visit_category: VisitCategory };
  /**
   * Owner review 2026-10-31: writes the follow-up records of this arrival (an entitlement for a new consultation, a redemption for a
   * follow-up) once the appointment row exists - run by the caller inside the same transaction, under the same lock.
   */
  record: (tx: Prisma.TransactionClient, appointment_id: string) => Promise<void>;
}

export type ArrivalDecider = (tx: Prisma.TransactionClient, subject: ArrivalSubject) => Promise<ArrivalDecision | null>;

let decider: ArrivalDecider | null = null;

export const registerArrivalCategory = (next: ArrivalDecider) => {
  decider = next;
};

/** Takes the (organisation, patient, provider) lock inside `tx`, reads the arrivals and decides. `null` = nothing registered. */
export const decideArrival: ArrivalDecider = (tx, subject) => (decider ? decider(tx, subject) : Promise.resolve(null));
