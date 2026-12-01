import type { Invoice } from '../../api/invoices';
import * as paymentsApi from '../../api/payments';
import { loadOrganizationHeader } from './reportHeaders';
import type { Translate } from './status';

export interface PaymentTicketPdfInput {
  paymentId: string;
  /** A reprint (from the invoice page) is marked as a copy. */
  copy: boolean;
  /** The session's organisation (the logo is read for the letterhead; the names, licence and VAT number come with the ticket). */
  organization: { id: string; name: string; name_ar: string | null; tax_id?: string | null } | null | undefined;
  rtl: boolean;
  language: string;
  t: Translate;
}

/**
 * v1.63.12 (MVP §12 rule 46): the collection ticket of one payment or refund as an 80 mm PDF - the data is read from the API
 * (`GET /payments/:id/ticket`), the logo from the clinic's letterhead. `@react-pdf/renderer` stays a lazy chunk: the report and the QR
 * are imported only here, when a menu item needs them.
 */
export const buildPaymentTicketBlob = async ({ paymentId, copy, organization, rtl, language, t }: PaymentTicketPdfInput): Promise<Blob> => {
  const [{ buildTicketReportBlob }, { qrPathOf }, header, ticket] = await Promise.all([
    import('../../reports/TicketReport'),
    import('../../reports/qr'),
    loadOrganizationHeader(organization, t('reports.tax_number')),
    paymentsApi.ticket(paymentId),
  ]);
  return buildTicketReportBlob({ ticket, organization: header, qr: await qrPathOf(ticket.qr?.text), copy, rtl, language, t });
};

export interface NoChargeTicketVisit {
  ticketNumber?: number | null;
  room?: string | null;
}

// Check the recorded consultation price as well as the total, since a discount can settle a priced invoice at zero.
export const isNoChargeFollowUpInvoice = (invoice: Invoice): boolean =>
  invoice.status === 'paid' && !!invoice.appointment_id && !!invoice.invoice_number && Number(invoice.total) === 0 &&
  invoice.items?.length === 1 && invoice.items.some((item) =>
    item.line_kind === 'consultation' && item.service_id === null &&
    item.description === 'Follow-up consultation' && Number(item.unit_price) === 0,
  );

export const buildNoChargeTicketBlob = async ({
  invoice, visit, organization, rtl, language, t,
}: Omit<PaymentTicketPdfInput, 'paymentId' | 'copy'> & { invoice: Invoice; visit: NoChargeTicketVisit }): Promise<Blob> => {
  const [{ buildNoChargeTicketReportBlob }, header] = await Promise.all([
    import('../../reports/TicketReport'),
    loadOrganizationHeader(organization, t('reports.tax_number')),
  ]);
  return buildNoChargeTicketReportBlob({ invoice, visit, organization: header, rtl, language, t });
};
