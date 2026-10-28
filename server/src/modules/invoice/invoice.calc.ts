import { invoiceTotals, lineNet, lineShares, type CoverageInput, type FileTypeValue, type LineKindValue, type LineShares } from '../../shared/billing-math';
import { fromUnits, toUnits } from '../../shared/currency-context';

/**
 * 022 research R1/R5: the glue between stored invoice rows and the pure cents math of `shared/billing-math.ts` — no I/O.
 * Money enters as decimals (strings or numbers) and leaves as 2-decimal strings.
 */

type Decimalish = { toString(): string } | string | number;

export interface LineInput {
  line_kind: LineKindValue;
  quantity: number;
  unit_price: Decimalish;
  discount: Decimalish;
  vat_exempt: boolean;
}

/** The snapshot every line and total of an invoice is computed against. */
export interface PricingHeader {
  file_type: FileTypeValue;
  discount_pct: Decimalish | null;
  copay_pct: Decimalish | null;
  medication_copay_pct: Decimalish | null;
  coverage_expired: boolean;
  vat_rate: Decimalish;
  vat_exempt_reason: 'none' | 'citizen';
  discount_type: 'fixed' | 'percentage' | null;
  discount_amount: Decimalish;
}

export interface Settled {
  patient_paid: Decimalish;
  insurer_paid: Decimalish;
  credit_patient: Decimalish;
  credit_insurer: Decimalish;
}

const num = (v: Decimalish | null): number | null => (v === null ? null : Number(v.toString()));

export const coverageOf = (h: PricingHeader): CoverageInput => ({
  file_type: h.file_type,
  discount_pct: num(h.discount_pct),
  copay_pct: num(h.copay_pct),
  medication_copay_pct: num(h.medication_copay_pct),
  expired: h.coverage_expired,
});

/** One line priced: its net, the patient and insurer shares and the tax of each, in cents. */
export const priceLine = (line: LineInput, header: PricingHeader): LineShares =>
  lineShares(
    { net: lineNet(toUnits(line.unit_price.toString()), line.quantity, toUnits(line.discount.toString())), line_kind: line.line_kind, vat_exempt: line.vat_exempt },
    coverageOf(header),
    { rate: Number(header.vat_rate.toString()), citizen_exempt: header.vat_exempt_reason === 'citizen' }
  );

/** The line's stored columns (money strings) for a priced line. */
export const lineColumns = (s: LineShares) => ({
  total: fromUnits(s.net),
  patient_share: fromUnits(s.patient_share),
  insurer_share: fromUnits(s.insurer_share),
  patient_tax: fromUnits(s.patient_tax),
  insurer_tax: fromUnits(s.insurer_tax),
});

/** The invoice's stored totals for its priced lines (v1.0 names `paid_amount` / `balance` kept in step). */
export const totalColumns = (lines: LineShares[], header: PricingHeader, settled: Settled) => {
  const discount =
    header.discount_type && Number(header.discount_amount.toString()) > 0
      ? { type: header.discount_type, amount: header.discount_type === 'fixed' ? toUnits(header.discount_amount.toString()) : Number(header.discount_amount.toString()) }
      : null;
  const totals = invoiceTotals(lines, discount, {
    patient_paid: toUnits(settled.patient_paid.toString()),
    insurer_paid: toUnits(settled.insurer_paid.toString()),
    credit_patient: toUnits(settled.credit_patient.toString()),
    credit_insurer: toUnits(settled.credit_insurer.toString()),
  });
  return {
    subtotal: fromUnits(totals.subtotal),
    tax_amount: fromUnits(totals.tax_amount),
    total: fromUnits(totals.total),
    patient_total: fromUnits(totals.patient_total),
    insurer_total: fromUnits(totals.insurer_total),
    patient_balance: fromUnits(totals.patient_balance),
    insurer_balance: fromUnits(totals.insurer_balance),
    balance: fromUnits(totals.patient_balance),
  };
};
