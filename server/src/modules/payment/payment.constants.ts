/** Rule 18: insurer money is recorded as insurer payments, so a patient payment never carries the `insurance` method. */
export const PAYMENT_METHODS = ['cash', 'card', 'bank_transfer', 'other'] as const;

/** Statuses of an invoice that can take a payment (rule 8: a cancelled one never can; a draft has no balance yet). */
export const PAYABLE_STATUSES: readonly string[] = ['issued', 'partially_paid', 'overdue'];

/** Payment numbers: `PAY-00001`, one running counter per organisation (no yearly restart, rule 20). */
export const PAYMENT_PREFIX = 'PAY';
