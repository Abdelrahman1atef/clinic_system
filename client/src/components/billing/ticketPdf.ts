import type { TodayCard } from '../../api/appointments';
import * as paymentsApi from '../../api/payments';
import { fromMinor, minorDigits, toMinor, zeroAmount } from '../../utils/currencyUnits';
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

export interface VisitTicketInput {
  patient: { name: string; name_ar: string | null; patient_number: string };
  provider: { name: string; name_ar: string | null } | null;
  visit: { ticketNumber: number | null; room: string | null; date: string };
  /** What the patient owes at the moment it prints; `null` prints a dash. */
  amount: string | null;
  currency: string;
  /** The session's organisation (the logo is read for the letterhead; the names, licence and VAT number come with the ticket). */
  organization: { id: string; name: string; name_ar: string | null; tax_id?: string | null } | null | undefined;
  rtl: boolean;
  language: string;
  t: Translate;
}

/**
 * The amount a visit ticket prints: what the patient owes at the moment it prints, read from the card the desk already has - no
 * request and nothing recalculated. Every live invoice of the visit counts (the check-in invoice and the visit's own); a visit with
 * no invoice prints its consultation fee, or a dash when the clinic never chose one, and a visit marked no charge prints zero.
 * `null` means the ticket prints a dash rather than inventing a figure - a doctor's summary read carries no balance at all.
 */
export const visitTicketAmount = (
  card: Pick<TodayCard, 'invoice' | 'checkin_invoice' | 'billing_state' | 'consultation_fee'>,
  currency: string,
): string | null => {
  // the same invoice can arrive twice: the card names the check-in one as `invoice` too (`source: 'check_in'`)
  const invoices = new Map<string, string | undefined>();
  for (const invoice of [card.checkin_invoice, card.invoice]) {
    if (invoice && !invoices.has(invoice.id)) invoices.set(invoice.id, invoice.patient_balance);
  }
  if (invoices.size > 0) {
    const balances = [...invoices.values()];
    if (balances.some((balance) => balance === undefined || balance === null)) return null;
    const digits = minorDigits(currency);
    return fromMinor(balances.reduce((sum, balance) => sum + toMinor(balance as string, digits), 0), digits);
  }
  // zero in the currency's own digits: a two-decimal zero would round fils away in a three-decimal currency (12 rule 36)
  if (card.billing_state?.state === 'no_charge') return zeroAmount(minorDigits(currency));
  return card.consultation_fee ?? null;
};

/**
 * The 80 mm visit ticket of one arrival - the ticket every patient who takes a queue number gets, whatever he owes (see
 * `VisitTicketReport`). It needs no invoice and no payment: the amount is only what the card already shows.
 */
export const buildVisitTicketBlob = async ({
  patient, provider, visit, amount, currency, organization, rtl, language, t,
}: VisitTicketInput): Promise<Blob> => {
  const [{ buildVisitTicketReportBlob }, header] = await Promise.all([
    import('../../reports/TicketReport'),
    loadOrganizationHeader(organization, t('reports.tax_number')),
  ]);
  return buildVisitTicketReportBlob({ patient, provider, visit, amount, currency, organization: header, rtl, language, t });
};
