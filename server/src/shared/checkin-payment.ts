/**
 * 039 (MVP v1.35 §8 rule 22, §12 rule 33): a seam between the appointment's check-in and billing — whether the consultation
 * must be paid before the patient waits for the doctor — without the appointment module importing billing (billing already
 * imports the appointment module, through the visit category). Billing registers its answer on import
 * (`invoice.hooks.ts`, loaded with the invoice routes); with nothing registered (a command-line tool that loads no billing)
 * nothing is due and a check-in goes straight to the waiting room.
 */

/** What billing needs of the appointment being checked in. */
export interface CheckInPaymentQuery {
  appointment_id: string;
  organization_id: string;
  /** The person checking the patient in (the visit category is read as them, with the full scope). */
  actor: { id: string; organization_id: string; branch_id: string };
}

/** True while the consultation is due: the clinic requires it, the fee is above 0 and the check-in invoice does not satisfy the rule. */
export type CheckInPaymentGate = (query: CheckInPaymentQuery) => Promise<boolean>;

let gate: CheckInPaymentGate | null = null;

/** Billing's answer (one registration; registering again replaces it — tests may swap it). */
export const registerCheckInPaymentGate = (next: CheckInPaymentGate) => {
  gate = next;
};

export const checkInPaymentDue = (query: CheckInPaymentQuery): Promise<boolean> => (gate ? gate(query) : Promise.resolve(false));
