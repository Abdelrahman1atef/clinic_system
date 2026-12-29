/**
 * 022 research R1 (MVP v1.17 §12 rules 14-18): every billing amount is computed here in integer MINOR UNITS, so shares
 * and taxes add up exactly (SC-002). 045 (MVP v1.43 §12 rule 36): the unit is the clinic currency's own — halalas, or fils
 * for KWD / BHD / OMR / JOD — converted by `toUnits` / `fromUnits` (shared/currency-context) before and after. Pure
 * functions, no I/O. The client mirrors this file line by line in `client/src/components/billing/math.ts`; both are
 * checked against `tests/fixtures/billing-reference.json`.
 *
 * Percentages arrive as ordinary numbers (12.5 = 12.5 %) and are held as hundredths of a percent internally.
 */

export type FileTypeValue = 'cash' | 'discount' | 'insurance';
export type LineKindValue = 'consultation' | 'procedure' | 'medication' | 'other' | 'plan_agreement';
export type InvoiceStatusValue = 'draft' | 'issued' | 'partially_paid' | 'paid' | 'overdue' | 'cancelled' | 'refunded';
export type VisitCategoryValue = 'new_consultation' | 'follow_up' | 'treatment_session' | 'pending_classification';

/** Decimal money (number or "12.50") to integer cents — two-decimal only (the reference fixture); clinic code uses `toUnits`. */
export const toCents = (value: number | string): number => Math.round(Number(value) * 100);

/** Integer cents to a 2-decimal string ("12.50"). */
export const fromCents = (cents: number): string => (cents / 100).toFixed(2);

/** round-half-up of a * b / d for non-negative integers, in exact integer arithmetic. */
const mulDivRound = (a: number, b: number, d: number): number => Math.floor((2 * a * b + d) / (2 * d));

/** Percentage (0-100, up to 2 decimals) to hundredths of a percent. */
const hundredths = (pct: number): number => Math.round(pct * 100);

/** A line's net: unit price x quantity - the manual line discount (never below 0). */
export const lineNet = (unit_price: number, quantity: number, discount: number): number => Math.max(0, unit_price * quantity - discount);

export interface CoverageInput {
  file_type: FileTypeValue;
  discount_pct?: number | null;
  copay_pct?: number | null;
  medication_copay_pct?: number | null;
  /** An insurance card past its expiry is billed as cash (rule 16). */
  expired?: boolean;
}

export interface TaxInput {
  /** VAT rate in percent. */
  rate: number;
  /** The invoice is citizen-exempt (rule 15): every line carries no tax. */
  citizen_exempt: boolean;
}

export interface LineSharesInput {
  net: number;
  line_kind: LineKindValue;
  vat_exempt: boolean;
}

export interface LineShares {
  net: number;
  patient_share: number;
  insurer_share: number;
  patient_tax: number;
  insurer_tax: number;
}

/** Tax of one share: share x rate, 0 when the line or the invoice is exempt. */
export const taxOf = (share: number, rate: number, exempt: boolean): number => (exempt ? 0 : mulDivRound(share, hundredths(rate), 10000));

/** Rule 15: the patient and insurer shares of one line, and the tax of each. */
export const lineShares = (line: LineSharesInput, coverage: CoverageInput, tax: TaxInput): LineShares => {
  const { net } = line;
  let patient_share = net;
  let insurer_share = 0;

  const asCash = coverage.file_type === 'cash' || (coverage.file_type === 'insurance' && coverage.expired === true);
  if (!asCash && coverage.file_type === 'discount') {
    patient_share = mulDivRound(net, 10000 - hundredths(coverage.discount_pct ?? 0), 10000);
  } else if (!asCash && coverage.file_type === 'insurance') {
    const copay = line.line_kind === 'medication' ? (coverage.medication_copay_pct ?? coverage.copay_pct ?? 100) : (coverage.copay_pct ?? 100);
    // The insurer's part is rounded down, so the rounding cent goes to the patient.
    insurer_share = Math.floor((net * (10000 - hundredths(copay))) / 10000);
    patient_share = net - insurer_share;
  }

  const exempt = line.vat_exempt || tax.citizen_exempt;
  return {
    net,
    patient_share,
    insurer_share,
    patient_tax: taxOf(patient_share, tax.rate, exempt),
    insurer_tax: taxOf(insurer_share, tax.rate, exempt),
  };
};

export interface InvoiceDiscount {
  type: 'fixed' | 'percentage';
  /** Cents for `fixed`, a percentage for `percentage`. */
  amount: number;
}

export interface Settled {
  patient_paid: number;
  insurer_paid: number;
  credit_patient: number;
  credit_insurer: number;
}

export interface InvoiceTotals {
  subtotal: number;
  discount_applied: number;
  tax_amount: number;
  total: number;
  patient_total: number;
  insurer_total: number;
  patient_balance: number;
  insurer_balance: number;
}

/**
 * Rule 15 totals. The invoice-level discount applies to the patient share only (capped at it); the patient's tax is
 * scaled with the discounted share.
 */
export const invoiceTotals = (lines: LineShares[], discount: InvoiceDiscount | null, settled: Settled): InvoiceTotals => {
  const subtotal = lines.reduce((sum, l) => sum + l.net, 0);
  const patientShare = lines.reduce((sum, l) => sum + l.patient_share, 0);
  const insurerShare = lines.reduce((sum, l) => sum + l.insurer_share, 0);
  const patientTax = lines.reduce((sum, l) => sum + l.patient_tax, 0);
  const insurerTax = lines.reduce((sum, l) => sum + l.insurer_tax, 0);

  let discount_applied = 0;
  if (discount && patientShare > 0) {
    discount_applied = discount.type === 'fixed' ? discount.amount : mulDivRound(patientShare, hundredths(discount.amount), 10000);
    discount_applied = Math.min(Math.max(0, discount_applied), patientShare);
  }
  const discountedShare = patientShare - discount_applied;
  const patientTaxAfter = patientShare > 0 ? mulDivRound(patientTax, discountedShare, patientShare) : 0;

  const patient_total = discountedShare + patientTaxAfter;
  const insurer_total = insurerShare + insurerTax;
  return {
    subtotal,
    discount_applied,
    tax_amount: patientTaxAfter + insurerTax,
    total: patient_total + insurer_total,
    patient_total,
    insurer_total,
    patient_balance: patient_total - settled.patient_paid - settled.credit_patient,
    insurer_balance: insurer_total - settled.insurer_paid - settled.credit_insurer,
  };
};

export interface StatusInput {
  patient_credit_applied?: number;
  patient_total: number;
  insurer_total: number;
  /** Sum of the invoice's payment rows. */
  patient_received: number;
  /** Sum of the invoice's refund rows. */
  patient_refunded: number;
  insurer_paid: number;
  credit_patient: number;
  credit_insurer: number;
  /** ISO dates (YYYY-MM-DD); `due_date` may be null. */
  due_date: string | null;
  today: string;
}

/** True when the invoice is past its due date (rule 23). */
export const isPastDue = (due_date: string | null, today: string): boolean => due_date !== null && today > due_date;

/**
 * Rule 18: the status of an issued invoice after any payment, refund or credit. Rule 23: past its due date with a patient
 * balance it is overdue, whether or not part of it was paid.
 */
export const statusOf = (i: StatusInput): InvoiceStatusValue => {
  const patient_paid = i.patient_received - i.patient_refunded;
  const applied = i.patient_credit_applied ?? 0;
  const patient_balance = i.patient_total - patient_paid - i.credit_patient - applied;
  const insurer_balance = i.insurer_total - i.insurer_paid - i.credit_insurer;

  if (patient_balance <= 0 && insurer_balance <= 0) {
    return i.patient_received > 0 && patient_paid === 0 && applied <= 0 ? 'refunded' : 'paid';
  }
  if (patient_balance > 0 && isPastDue(i.due_date, i.today)) return 'overdue';
  return patient_paid + applied > 0 ? 'partially_paid' : 'issued';
};

export interface ConsultationFeeInput {
  provider: { new_consultation_fee: number | null; follow_up_fee: number | null };
  category: VisitCategoryValue;
  /** 049 (MVP v1.47 §5 SR2): `null` = the clinic never chose its default. */
  settings: {
    default_new_consultation_fee: number | null;
    default_follow_up_fee: number | null;
    /** Owner decision 2026-12-29: the clinic's price for each numbered follow-up in the window (1 = the first). A number with no
     * row takes `default_follow_up_fee`, and no list at all means that one fee prices every follow-up - the behaviour before the
     * ladder existed, which is why a clinic that never opens the card charges exactly what it charged before. */
    follow_up_fees?: ReadonlyArray<{ sequence: number; amount: number | null }> | null;
  };
  /** The follow-up number this visit is inside its window (1 = the first). Absent on a new consultation, and on a visit whose
   * number is not known yet - then the ladder cannot be read and the clinic's single fee applies. */
  follow_up_sequence?: number | null;
}

/**
 * Rule 14: the consultation fee of a visit in minor units; 0 means no line. The provider's own fee (even 0) wins, else the
 * clinic default. 049 (MVP v1.47 §5 SR2): `null` when neither was chosen — the fee is **not set**, never read as 0.
 */
/**
 * The clinic's price for one numbered follow-up, in minor units - `null` when the clinic set none for that number, which leaves the
 * single fee to price it. `sequence` is the follow-up's number inside its window, the same number the policy card shows.
 */
export const followUpFeeFor = (
  fees: ReadonlyArray<{ sequence: number; amount: number | null }> | null | undefined,
  sequence: number | null | undefined,
): number | null => {
  if (sequence === null || sequence === undefined) return null;
  const row = fees?.find((fee) => fee.sequence === sequence);
  return row === undefined ? null : row.amount;
};

/**
 * Rule 14: the consultation fee of a visit in minor units; 0 means no line. The provider's own fee (even 0) wins, else - for a
 * follow-up - the clinic's price for that follow-up's number, else the clinic's single fee. 049 (MVP v1.47 §5 SR2): `null` when
 * none of them was ever chosen — the fee is **not set**, never read as 0.
 *
 * The order matters and is deliberate: a doctor's own follow-up fee is one number for all of their follow-ups, so it overrides the
 * clinic's ladder rather than being a fallback from it. The ladder is the clinic's default per number, not a second opinion on a
 * doctor who priced their own work.
 */
export const consultationFee = ({ provider, category, settings, follow_up_sequence }: ConsultationFeeInput): number | null =>
  // 056 (MVP v1.56 §12 rule 14): a session of an open treatment plan has no consultation fee - never *not set*.
  // Owner review 2026-10-31: a visit still pending classification asks for no consultation fee either (nothing is exempted by default).
  category === 'treatment_session' || category === 'pending_classification'
    ? 0
    : category === 'new_consultation'
      ? (provider.new_consultation_fee ?? settings.default_new_consultation_fee)
      : (provider.follow_up_fee ?? followUpFeeFor(settings.follow_up_fees, follow_up_sequence) ?? settings.default_follow_up_fee);

/** 039 (MVP v1.35 §12 rule 33): how much of the check-in invoice admits the patient to the waiting room. */
export type CheckinPaymentRuleValue = 'full_share' | 'any_amount';

export interface CheckInPaymentInput {
  status: InvoiceStatusValue;
  /** Cents. */
  patient_balance: number;
  /** Cents: the patient's payments less their refunds. */
  patient_paid: number;
}

/**
 * Rule 33 (v1.35): the check-in invoice admits the patient once it is issued and — `full_share` — the patient's whole share is
 * settled, or — `any_amount` — a patient payment stands (or nothing is left to pay). The status `paid` is never required: an
 * insured patient's invoice stays `partially_paid` while the insurer owes.
 */
export const checkInPaymentSatisfied = (rule: CheckinPaymentRuleValue, invoice: CheckInPaymentInput): boolean => {
  if (invoice.status === 'draft' || invoice.status === 'cancelled') return false;
  if (invoice.patient_balance <= 0) return true;
  return rule === 'any_amount' && invoice.patient_paid > 0;
};
