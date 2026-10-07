/** 022 US8: insurer payments number as `IP-00001`, one running counter per organisation (no yearly restart, rule 20). */
export const INSURER_PAYMENT_PREFIX = 'IP';

export const INSURER_PAYMENT_METHODS = ['bank_transfer', 'cheque', 'other'] as const;

/** Statuses of an invoice that can take insurer money (an invoice is only ever owed once it is issued, and never when cancelled). */
export const RECEIVABLE_STATUSES: readonly string[] = ['issued', 'partially_paid', 'overdue'];

/** Ageing buckets of the receivables (rule 22), in days since the invoice date: 0-30, 31-60, 61-90, over 90. */
export const ageingBucket = (ageDays: number): 'd0_30' | 'd31_60' | 'd61_90' | 'd90_plus' =>
  ageDays <= 30 ? 'd0_30' : ageDays <= 60 ? 'd31_60' : ageDays <= 90 ? 'd61_90' : 'd90_plus';
