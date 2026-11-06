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
