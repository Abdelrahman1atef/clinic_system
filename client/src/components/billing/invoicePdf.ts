import type { Invoice } from '../../api/invoices';
import type { LabelMode } from '../dental/teeth';
import { loadOrganizationHeader, patientHeaderOf } from './reportHeaders';
import type { Translate } from './status';

export async function buildInvoicePdfBlob(
  invoice: Invoice,
  clinic: Parameters<typeof loadOrganizationHeader>[0],
  language: string,
  t: Translate,
  toothMode: LabelMode,
) {
  const [{ buildInvoiceReportBlob }, { qrPathOf }, organization] = await Promise.all([
    import('../../reports/InvoiceReport'),
    import('../../reports/qr'),
    loadOrganizationHeader(clinic, t('reports.tax_number')),
  ]);
  const document = invoice.einvoice?.documents.find((entry) => entry.kind === 'invoice' && entry.buyer_kind === 'patient');
  const phase1 = invoice.einvoice?.phase1;
  const einvoice = document
    ? { qr: await qrPathOf(document.qr), test: document.test, seller: document.seller, issuedAt: document.issued_at, print: document.print }
    : phase1
      ? { qr: await qrPathOf(phase1.qr), test: false, seller: phase1.seller, issuedAt: invoice.issued_at ?? undefined, print: null }
      : null;
  return buildInvoiceReportBlob({
    invoice, patient: patientHeaderOf(invoice.patient), organization, rtl: language.startsWith('ar'), language, t, einvoice, toothMode,
  });
}
