import { AppError } from '../../shared/errors';
import { CITIZEN_EXEMPTION } from './clinic-einvoice.constants';
import type { UblLine, UblParty, UblTaxSubtotal, UblSubtype } from '../../shared/einvoicing/ubl';

/**
 * 063 (spec Open decision A — OWNER DECISION PENDING): which ZATCA documents an invoice produces and for which buyer. This file is the ONE place that rule
 * lives. `patient_only` (built, the default until the owner decides) makes one simplified document to the patient for the whole invoice; `split` (one
 * standard document to the insurer for its share, cleared, plus one simplified document to the patient for the co-pay) is the recommended default once the
 * owner confirms and is added here behind the same interface (task T050) - nothing outside this file changes.
 *
 * Money in HALALAS (integers). The mapping never rounds on its own: a total that cannot be reproduced to the halala is refused (FR-015, `amount_mismatch`).
 */
export interface InvoiceLineFacts {
  description: string;
  quantity: number;
  unit_price: number;
  net: number;
  patient_share: number;
  insurer_share: number;
  patient_tax: number;
  insurer_tax: number;
  vat_exempt: boolean;
}

export interface InvoiceFacts {
  number: string;
  lines: InvoiceLineFacts[];
  /** Stored totals: the document must reproduce them exactly. */
  patient_total: number;
  insurer_total: number;
  total: number;
  tax_amount: number;
  vat_rate: number;
  citizen_exempt: boolean;
}

export interface BuyerFacts {
  name: string;
  name_ar: string | null;
  national_id: string | null;
  /** `national_id` for a citizen's ID; anything else (an iqama) cannot carry the citizen healthcare exemption. */
  national_id_type: string | null;
}

export interface DocumentPlan {
  buyer_kind: 'patient' | 'insurer';
  subtype: UblSubtype;
  buyer: UblParty;
  lines: UblLine[];
  taxSubtotals: UblTaxSubtotal[];
  totals: { lineExtension: string; taxExclusive: string; taxInclusive: string; taxTotal: string; payable: string };
  /** Document totals in halalas, for the amount check. */
  halalas: { net: number; tax: number; gross: number };
}

export const money = (halalas: number): string => (halalas / 100).toFixed(2);

/** Splits `total` over `weights` with the largest-remainder method: the parts add up to `total` exactly. */
export const allocate = (total: number, weights: number[]): number[] => {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (total === 0 || sum === 0) return weights.map(() => 0);
  const exact = weights.map((w) => (total * w) / sum);
  const parts = exact.map(Math.floor);
  let rest = total - parts.reduce((a, b) => a + b, 0);
  const order = exact.map((value, index) => ({ index, fraction: value - Math.floor(value) })).sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let k = 0; rest > 0; k = (k + 1) % order.length, rest -= 1) parts[order[k].index] += 1;
  return parts;
};

const refuse = (key: string, details?: unknown) => new AppError(409, key, details);

/** FR-029: a service line exempt for any reason other than the citizen exemption cannot be e-invoiced in the first release (planner decision 2026-11-03). */
export const assertSupportedLines = (invoice: InvoiceFacts): void => {
  if (invoice.citizen_exempt) return;
  const exempt = invoice.lines.filter((l) => l.vat_exempt).map((l) => l.description);
  if (exempt.length > 0) throw refuse('einvoicing.exempt_line_unsupported', { services: exempt });
  if (invoice.vat_rate <= 0 && invoice.tax_amount > 0) throw refuse('einvoicing.vat_not_configured');
};

/** `patient_only`: one simplified document for the whole invoice (patient share after the invoice discount plus the insurer share). */
export const planPatientOnly = (invoice: InvoiceFacts, buyer: BuyerFacts): DocumentPlan => {
  assertSupportedLines(invoice);
  const lines = invoice.lines;
  const patientShareTotal = lines.reduce((s, l) => s + l.patient_share, 0);
  const insurerTaxTotal = lines.reduce((s, l) => s + l.insurer_tax, 0);
  const patientTaxAfter = invoice.tax_amount - insurerTaxTotal;
  const discountedShare = invoice.patient_total - patientTaxAfter;
  const discount = patientShareTotal - discountedShare;
  if (discount < 0 || patientTaxAfter < 0) throw refuse('einvoicing.amount_mismatch', { invoice: invoice.number });

  const discountParts = allocate(discount, lines.map((l) => l.patient_share));
  const patientTaxParts = allocate(patientTaxAfter, lines.map((l) => l.patient_tax));
  const citizen = invoice.citizen_exempt;
  if (citizen && (!buyer.national_id || buyer.national_id_type !== 'national_id')) throw refuse('einvoicing.buyer_id_missing', { fix: ['patient_national_id', 'admit_unpaid'] });

  let net = 0;
  let tax = 0;
  const ublLines: UblLine[] = lines.map((l, index) => {
    const lineNet = l.patient_share - discountParts[index] + l.insurer_share;
    const lineTax = patientTaxParts[index] + l.insurer_tax;
    net += lineNet;
    tax += lineTax;
    return {
      id: index + 1,
      name: l.description,
      quantity: String(l.quantity),
      unitPrice: money(l.unit_price),
      net: money(lineNet),
      vatAmount: money(lineTax),
      vatRate: citizen ? '0.00' : invoice.vat_rate.toFixed(2),
      category: citizen ? 'Z' : 'S',
      allowance: l.unit_price * l.quantity - lineNet !== 0 ? money(l.unit_price * l.quantity - lineNet) : undefined,
    };
  });
  const gross = net + tax;
  const taxSubtotals: UblTaxSubtotal[] = [
    citizen
      ? { category: 'Z', rate: '0.00', taxable: money(net), tax: money(tax), exemptionCode: CITIZEN_EXEMPTION.code, exemptionText: CITIZEN_EXEMPTION.text }
      : { category: 'S', rate: invoice.vat_rate.toFixed(2), taxable: money(net), tax: money(tax) },
  ];
  return {
    buyer_kind: 'patient',
    subtype: '02',
    // Data minimisation: a patient's name and national ID go into the document only where ZATCA requires them - private healthcare to a citizen.
    buyer: citizen ? { name: buyer.name_ar || buyer.name, nationalId: buyer.national_id } : { name: '' },
    lines: ublLines,
    taxSubtotals,
    totals: { lineExtension: money(net), taxExclusive: money(net), taxInclusive: money(gross), taxTotal: money(tax), payable: money(gross) },
    halalas: { net, tax, gross },
  };
};

/** The seam: which plan the clinic's mode asks for. `split` is not built yet - the owner's answer to Open decision A decides it (task T050). */
export const planDocuments = (mode: 'patient_only' | 'split', invoice: InvoiceFacts, buyer: BuyerFacts): DocumentPlan[] => {
  if (mode === 'split') throw new AppError(501, 'einvoicing.split_not_built');
  return [planPatientOnly(invoice, buyer)];
};
