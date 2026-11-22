import { toUnits } from './currency-context';

/**
 * 062 FR-011 (v1.63.12 rule 46): what the patient had paid and still owed on an invoice WITH one payment - the rows up to and including it, and the credit notes made by then
 * (by `created_at`). The one calculation behind the 80 mm ticket's *Paid so far* / *Remaining* and the invoice detail's `balance_after` of each payment, so a receipt and the
 * ticket of the same payment print the same figure, and neither moves when a later payment, refund or credit note is made. Pure, in the currency's minor units.
 */
const units = (d: { toString(): string }) => toUnits(d.toString());
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

export interface StandingPayment {
  id: string;
  kind: string;
  amount: { toString(): string };
}

export interface StandingCredit {
  created_at: Date;
  patient_amount: { toString(): string };
}

interface StandingApplication {
  created_at: Date;
  amount: { toString(): string };
}

/** `payments` oldest first (created order); `at` is the payment's own `created_at`. */
export const standingWith = (input: {
  patientTotal: { toString(): string };
  payments: readonly StandingPayment[];
  credits: readonly StandingCredit[];
  applications?: { received: readonly StandingApplication[]; sent: readonly StandingApplication[] };
  paymentId: string;
  at: Date;
}) => {
  const index = input.payments.findIndex((p) => p.id === input.paymentId);
  const upTo = index >= 0 ? input.payments.slice(0, index + 1) : input.payments;
  const netPaid = sum(upTo.map((p) => (p.kind === 'refund' ? -units(p.amount) : units(p.amount))));
  const credited = sum(input.credits.filter((c) => c.created_at.getTime() <= input.at.getTime()).map((c) => units(c.patient_amount)));
  const appliedBy = (rows: readonly StandingApplication[] = []) =>
    sum(rows.filter((row) => row.created_at.getTime() <= input.at.getTime()).map((row) => units(row.amount)));
  const applied = appliedBy(input.applications?.received) - appliedBy(input.applications?.sent);
  const remaining = Math.max(0, units(input.patientTotal) - credited - netPaid - applied);
  return { netPaid, credited, remaining };
};
