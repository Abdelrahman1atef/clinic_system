import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-pdf/renderer', () => {
  const passthrough = (name: string) => {
    const Component = (props: Record<string, unknown>) => props;
    Component.displayName = name;
    return Component;
  };
  return {
    Document: passthrough('Document'),
    Page: passthrough('Page'),
    View: passthrough('View'),
    Text: passthrough('Text'),
    Image: passthrough('Image'),
    StyleSheet: { create: (sheet: Record<string, unknown>) => sheet },
    Font: { register: vi.fn(), registerHyphenationCallback: vi.fn() },
  };
});

import { ReportDocument } from '../../reports/ReportDocument';
import { buildOrganizationHeader } from '../../reports/builders';
import { receiptLines } from '../../reports/ReceiptReport';
import { InvoiceReport, invoiceTotalLines } from '../../reports/InvoiceReport';
import { creditNoteLines } from '../../reports/CreditNoteReport';
import { switchLanguage, t as translate } from '../setup';
import { patientHeaderOf } from '../../components/billing/reportHeaders';
import type { Invoice } from '../../api/invoices';
import { serialize } from './serialize';

const t = (key: string) => key;
const patient = { id: 'p1', patient_number: 'P-1', first_name: 'Sara', last_name: 'Ali' };

/** 022 R12: the organisation header on billing documents, and the line builders of receipt, statement and invoice. */
describe('billing reports', () => {
  it('builds the organisation header with name, tax number, label and logo; nothing without a name', () => {
    expect(buildOrganizationHeader({ name: 'Smile Clinic', name_ar: 'عيادة', tax_id: '3100' }, 'data:image/png;base64,abc', 'Tax number')).toEqual({
      name: 'Smile Clinic', name_ar: 'عيادة', tax_id: '3100', tax_id_label: 'Tax number',
      address: null, phone: null, payment_instructions: null, address_ar: null, payment_instructions_ar: null,
      logo: 'data:image/png;base64,abc',
    });
    expect(buildOrganizationHeader({ name: 'Smile Clinic' }, null, 'Tax number')).toMatchObject({ tax_id: null, logo: null, name_ar: null });
    expect(buildOrganizationHeader(null, null, 'x')).toBeNull();
    expect(buildOrganizationHeader({ name: '' }, null, 'x')).toBeNull();
  });

  it('ReportDocument prints the letterhead only when an organisation is given (Arabic name in an Arabic document)', () => {
    const plain = ReportDocument({ title: 't', patient, rtl: false, children: null });
    const page = plain.props.children as { props: { children: unknown[] } };
    expect(page.props.children[0]).toBeFalsy();

    const org = { name: 'Smile Clinic', name_ar: 'عيادة الابتسامة', tax_id: '3100', tax_id_label: 'Tax number', logo: 'data:image/png;base64,abc' };
    const en = ReportDocument({ title: 't', patient, rtl: false, organization: org, children: null });
    expect(serialize(en)).toContain('Smile Clinic');
    expect(serialize(en)).toContain('3100');
    expect(serialize(en)).toContain('data:image/png;base64,abc');
    const ar = ReportDocument({ title: 't', patient, rtl: true, organization: org, children: null });
    expect(serialize(ar)).toContain('عيادة الابتسامة');
  });

  it('the receipt lists number, date, invoice, method, reference, the amount and the balance left', () => {
    const lines = receiptLines({
      payment: { payment_number: 'PAY-00007', amount: '50.00', payment_method: 'card', payment_date: '2026-10-07', reference_number: 'AUTH-1' },
      invoice: { invoice_number: 'INV-2026-00003', patient_balance: '65.00', currency: 'SAR' },
      language: 'en',
      t,
    });
    expect(lines.map((l) => l.label)).toEqual(['reports.receipt.number', 'invoice.date', 'reports.receipt.invoice', 'invoice.method', 'payment.reference', 'reports.receipt.amount', 'reports.receipt.balance_after']);
    expect(lines[0].value).toBe('PAY-00007');
    expect(lines[3].value).toBe('payment.method.card');
    expect(lines[5].value).toMatch(/50\.00/);
    expect(lines[6].value).toMatch(/65\.00/);
  });

  it('the receipt has no reference line without a reference', () => {
    const lines = receiptLines({
      payment: { payment_number: 'PAY-1', amount: '5.00', payment_method: 'cash', payment_date: '2026-10-07', reference_number: null },
      invoice: { invoice_number: null, patient_balance: '0.00', currency: 'SAR' },
      language: 'en',
      t,
    });
    expect(lines.some((l) => l.label === 'payment.reference')).toBe(false);
    expect(lines[2].value).toBe('invoice.draft');
  });

  // v1.63.11 (MVP §12 rule 45): the statement's rows, totals and credit-due figure moved to statement-report.test.tsx.

  it('the invoice totals add the insurer lines only for an insured invoice', () => {
    const inv = { currency: 'SAR', subtotal: '100.00', tax_amount: '15.00', total: '115.00', patient_total: '115.00', patient_paid: '0.00', patient_balance: '115.00', insurer_total: '0.00', insurer_balance: '0.00' } as Invoice;
    expect(invoiceTotalLines(inv, 'en', t)).toHaveLength(6);
    expect(invoiceTotalLines({ ...inv, insurer_total: '92.00', insurer_balance: '92.00' }, 'en', t)).toHaveLength(8);
  });

  it('prints the separate reception consultation invoice without adding it to service totals', () => {
    const inv = {
      id: 'service-bill', invoice_number: 'INV-SERVICE', invoice_date: '2026-12-04', due_date: null, status: 'draft',
      currency: 'SAR', subtotal: '100.00', tax_amount: '15.00', total: '115.00', patient_total: '115.00', patient_paid: '0.00',
      patient_balance: '115.00', insurer_total: '0.00', insurer_balance: '0.00', discount_amount: '0.00', items: [],
      consultation_invoice: { id: 'reception', invoice_number: 'INV-RECEPTION', status: 'paid', total: '230.00', patient_paid: '230.00', patient_balance: '0.00' },
    } as unknown as Invoice;
    const doc = JSON.stringify(InvoiceReport({ invoice: inv, patient, organization: null, rtl: false, language: 'en', t }));
    expect(doc).toContain('INV-RECEPTION');
    expect(doc).toContain('230.00');
    expect(doc).toContain('billing.separate_consultation');
    expect(invoiceTotalLines(inv, 'en', t).find((line) => line.label === 'invoice.total')?.value).toContain('115.00');
  });

  it('audit FIN-05: a discounted invoice prints its invoice discount and its line discounts', async () => {
    await switchLanguage('en');
    const inv = {
      id: 'inv2', invoice_number: 'INV-2026-00003', invoice_date: '2026-10-04', due_date: null, status: 'issued', currency: 'SAR', subtotal: '90.00', discount_amount: '9.00', tax_amount: '12.15',
      total: '93.15', patient_total: '93.15', patient_paid: '0.00', patient_balance: '93.15', insurer_total: '0.00', insurer_balance: '0.00', encounter: null,
      items: [{ id: 'l1', line_kind: 'procedure', service_id: null, description: 'Filling', quantity: 1, unit_price: '100.00', discount: '10.00', total: '90.00', vat_exempt: false, patient_tax: '13.50', insurer_tax: '0.00' }],
    } as unknown as Invoice;
    const totals = invoiceTotalLines(inv, 'en', t);
    expect(totals.map((l) => l.label)).toEqual(['invoice.subtotal', 'invoice.discount', 'reports.invoice.tax', 'invoice.total', 'invoice.patient_total', 'reports.invoice.paid', 'invoice.patient_balance']);
    expect(totals[1].value).toMatch(/-.*9\.00/);
    const doc = JSON.stringify(InvoiceReport({ invoice: inv, patient, organization: null, rtl: false, language: 'en', t: translate }));
    expect(doc).toContain('10.00');
    expect(doc).toContain('Discount');
  });

  it('the credit note names its VAT line with the invoice rate', async () => {
    await switchLanguage('en');
    const lines = creditNoteLines({
      note: { credit_number: 'CN-2026-00001', reason: 'Dropped', patient_amount: '115.00', insurer_amount: '0.00', patient_tax: '15.00', insurer_tax: '0.00' },
      invoice: { invoice_number: 'INV-2026-00001', currency: 'SAR', vat_rate: '15.00' },
      language: 'en',
      t: translate,
    });
    expect(lines.map((l) => l.label)).toContain('VAT (15.00 %)');
  });

  it('045: a fils credit note prints its VAT to the fils (§12 rule 36)', async () => {
    await switchLanguage('en');
    const lines = creditNoteLines({
      note: { credit_number: 'CN-2026-00002', reason: 'Dropped', patient_amount: '1.155', insurer_amount: '0.000', patient_tax: '0.075', insurer_tax: '0.000' },
      invoice: { invoice_number: 'INV-2026-00002', currency: 'KWD', vat_rate: '5.00' },
      language: 'en',
      t: translate,
    });
    const vat = lines.find((l) => l.label === 'VAT (5.00 %)');
    expect(vat?.value).toContain('0.075');
  });

  it('the invoice PDF names a consultation line in the document language from the visit category', async () => {
    await switchLanguage('ar');
    const inv = {
      id: 'inv1', invoice_number: 'INV-2026-00001', invoice_date: '2026-10-04', due_date: null, status: 'issued', currency: 'SAR', subtotal: '100.00', tax_amount: '15.00', total: '115.00',
      patient_total: '115.00', patient_paid: '0.00', patient_balance: '115.00', insurer_total: '0.00', insurer_balance: '0.00',
      encounter: { id: 'e1', encounter_number: 'ENC-1', encounter_date: '2026-10-04', visit_category: 'new_consultation' },
      items: [{ id: 'l0', line_kind: 'consultation', service_id: null, description: 'New consultation', quantity: 1, unit_price: '100.00', total: '100.00', vat_exempt: false, patient_tax: '15.00', insurer_tax: '0.00' }],
    } as unknown as Invoice;
    const doc = JSON.stringify(InvoiceReport({ invoice: inv, patient, organization: null, rtl: true, language: 'ar', t: translate }));
    expect(doc).toContain('استشارة جديدة');
    expect(doc).not.toContain('New consultation');
    await switchLanguage('en');
  });

  it('a reference with a display name only becomes a report patient header (Arabic name kept)', () => {
    expect(patientHeaderOf({ id: 'p1', patient_number: 'P-1', name: 'Sara Ali', name_ar: 'سارة علي' })).toMatchObject({ first_name: 'Sara Ali', first_name_ar: 'سارة علي', patient_number: 'P-1' });
    expect(patientHeaderOf({ id: 'p1', patient_number: 'P-1', name: 'Sara Ali', name_ar: null }).first_name_ar).toBeNull();
  });
});
