/** Rule 18: insurer money is recorded as insurer payments, so a patient payment never carries the `insurance` method. */
export const PAYMENT_METHODS = ['cash', 'card', 'bank_transfer', 'other'] as const;

/** Statuses of an invoice that can take a payment (rule 8: a cancelled one never can; a draft has no balance yet). */
export const PAYABLE_STATUSES: readonly string[] = ['issued', 'partially_paid', 'overdue'];

/** Audit FIN-13 (D6): how long an `Idempotency-Key` stays bound to the payment it first recorded. */
export const IDEMPOTENCY_KEEP_MS = 24 * 60 * 60 * 1000;

/** Payment numbers: `PAY-00001`, one running counter per organisation (no yearly restart, rule 20). */
export const PAYMENT_PREFIX = 'PAY';
