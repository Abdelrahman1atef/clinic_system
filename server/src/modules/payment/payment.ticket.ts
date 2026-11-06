import { fromUnits, toUnits } from '../../shared/currency-context';
import { personRef, type PersonRef } from '../../shared/person';
import { fromMinutes, isoDate, zonedDateTime } from '../../shared/time';
import type { TicketRow } from './payment.repository';

/**
 * v1.63.12 (MVP §12 rule 46): the data of the collection ticket - one payment (or refund), as the 80 mm *Payment receipt* prints it. Pure: the row comes from
 * `payment.repository.findForTicket`, every figure is the invoice's own stored one (never recalculated), and *Paid so far* / *Remaining* are worked out from the rows up to
 * this payment, so a reprint a month later shows exactly the first print.
 */

const units = (d: { toString(): string }) => toUnits(d.toString());
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

export interface TicketPerson extends PersonRef {
  license_number: string | null;
}

export interface TicketQr {
  text: string;
  /** A sandbox document: the ticket repeats the *Test document* statement of rule 43. */
  test: boolean;
}

/** The invoice's QR as its own print draws it: the signed patient document's (Phase 2), else the basic one kept on the invoice (Phase 1), else none - never invented. */
export interface InvoiceQrSource {
  documentQr: { qr: string; test: boolean } | null;
}

export const buildTicket = (row: TicketRow, source: InvoiceQrSource) => {
  const invoice = row.invoice;
  const org = invoice.organization;
  const at = zonedDateTime(row.created_at, org.timezone);
  const collectedDate = at.date;
  const provider = invoice.encounter ? invoice.encounter.provider : invoice.treatment_plan ? invoice.treatment_plan.provider : (invoice.appointment?.provider ?? null);
  const roomed = invoice.encounter?.appointment ?? invoice.appointment ?? null;

  // the account as it stood with this payment: its own row and the rows before it, the credit notes made by then
  const index = invoice.payments.findIndex((p) => p.id === row.id);
  const upTo = index >= 0 ? invoice.payments.slice(0, index + 1) : invoice.payments;
  const netPaid = sum(upTo.map((p) => (p.kind === 'refund' ? -units(p.amount) : units(p.amount))));
  const credited = sum(invoice.credit_notes.filter((c) => c.created_at.getTime() <= row.created_at.getTime()).map((c) => units(c.patient_amount)));
  const remaining = Math.max(0, units(invoice.patient_total) - credited - netPaid);

  const discountValue = units(invoice.discount_amount);
  const filePct = invoice.discount_pct ? Number(invoice.discount_pct.toString()) : 0;
  const insurerTotal = units(invoice.insurer_total);
  const qr: TicketQr | null = source.documentQr
    ? { text: source.documentQr.qr, test: source.documentQr.test }
    : invoice.einvoice_qr
      ? { text: invoice.einvoice_qr, test: false }
      : null;

  return {
    kind: row.kind,
    organization: { name: org.name, name_ar: org.name_ar, tax_id: org.tax_id || null, license_number: org.license_number || null },
    currency: org.currency,
    visit: { ticket_number: roomed?.ticket_number ?? null, room: roomed?.room?.name ?? null },
    doctor: provider ? ({ ...personRef(provider), license_number: provider.license_number || null } satisfies TicketPerson) : null,
    patient: { ...personRef(row.patient), patient_number: row.patient.patient_number },
    payment: {
      id: row.id,
      payment_number: row.payment_number,
      method: row.payment_method,
      amount: fromUnits(units(row.amount)),
      reference_number: row.reference_number,
      payment_date: isoDate(row.payment_date),
      collected_date: collectedDate,
      collected_time: fromMinutes(at.minutes),
      back_dated: isoDate(row.payment_date) !== collectedDate,
    },
    received_by: { ...personRef(row.receiver), employee_number: row.receiver.employee_number ?? null },
    invoice: { id: invoice.id, invoice_number: invoice.invoice_number, check_in: !!invoice.appointment_id && !invoice.encounter },
    // zero lines are left out: the print draws only what is present
    breakdown: {
      total: fromUnits(units(invoice.total)),
      discount: discountValue > 0 && invoice.discount_type ? { type: invoice.discount_type, value: fromUnits(discountValue) } : null,
      file_discount: invoice.file_type === 'discount' && invoice.bill_as !== 'cash' && filePct > 0
        ? { pct: filePct.toFixed(2), company: invoice.insurance_company ? { name: invoice.insurance_company.name, name_ar: invoice.insurance_company.name_ar } : null }
        : null,
      insurer: insurerTotal > 0
        ? {
            amount: fromUnits(insurerTotal),
            copay_pct: invoice.copay_pct ? Number(invoice.copay_pct.toString()).toFixed(2) : null,
            company: invoice.insurance_company ? { name: invoice.insurance_company.name, name_ar: invoice.insurance_company.name_ar } : null,
          }
        : null,
      patient_share: fromUnits(units(invoice.patient_total)),
    },
    standing: { paid_so_far: fromUnits(Math.max(0, netPaid)), remaining: fromUnits(remaining) },
    qr,
  };
};

export type Ticket = ReturnType<typeof buildTicket>;
