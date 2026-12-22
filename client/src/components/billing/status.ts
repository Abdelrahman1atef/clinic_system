import type { BadgeVariant } from '../ui';
import type { InvoicePerson, InvoiceStatus } from '../../api/invoices';
import { namePair } from '../../utils/names';

/** 022 contracts/ui.md: the invoice status chip's tone. */
export const INVOICE_STATUS_VARIANT: Record<InvoiceStatus, BadgeVariant> = {
  draft: 'secondary',
  issued: 'info',
  partially_paid: 'warning',
  paid: 'success',
  overdue: 'danger',
  cancelled: 'neutral',
  refunded: 'neutral',
};

/** A patient or provider reference in the reader's language (the Arabic name in Arabic, English without one). */
export const personName = (p: Pick<InvoicePerson, 'name' | 'name_ar'>, language: string): string => namePair(p.name, p.name_ar, language).primary;

/** Invoice numbers are shown as issued; a draft has none yet. */
export const invoiceLabel = (invoice: { invoice_number: string | null }, draftLabel: string): string => invoice.invoice_number ?? draftLabel;

/** The warning keys the server sends (`billing.card_expired`) as the client's translation keys (`billing.warnings.card_expired`). */
export const warningKey = (serverKey: string): string => `billing.warnings.${serverKey.replace(/^billing\./, '')}`;

/** Where an invoice lives. */
export const invoicePath = (id: string): string => `/billing/invoices/${id}`;

/** A translate function that takes interpolation options (i18next's `t`, or a test double). */
export type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * MVP v1.17 §12 rule 27: the reasons the system writes when it cancels a draft itself are translation keys (`invoice.nothing_to_bill`);
 * a person's reason is shown as typed.
 */
export const cancellationReasonText = (reason: string | null, t: Translate): string =>
  reason && /^invoice\.[a-z_]+$/.test(reason) ? t(reason, { defaultValue: reason }) : (reason ?? '');

export type VisitCategory = 'new_consultation' | 'follow_up';

/**
 * 022 review: the consultation line billing writes itself (no price-list service) is named in the interface language from the
 * visit category; any other line, or one without a category, shows its stored text (also the fallback of a missing key).
 */
export const lineDescription = (
  item: { line_kind: string; service_id: string | null; description: string },
  visitCategory: VisitCategory | null | undefined,
  t: Translate
): string =>
  item.line_kind === 'consultation' && !item.service_id && visitCategory ? t(`invoice.consultation_line.${visitCategory}`, { defaultValue: item.description }) : item.description;

/**
 * 050 (MVP v1.48 §12 rule 37), mirrored on the screen: `GET /payments/:id/ticket` serves a reader whose `payments:read`
 * is not `all` only the payments they took, and answers 404 for anyone else's (`payment.service.ts` `paymentTicket`).
 * Offering the action where the server refuses gives a button that exists only to be rejected - and a ticket is
 * reprinted from the desk that took the payment anyway.
 */
export const mayPrintTicket = (
  payment: { received_by: string | null },
  viewer: { id?: string | null; scope: 'all' | 'own' | 'summary' | 'financial' | null },
): boolean => viewer.scope === 'all' || (!!viewer.id && payment.received_by === viewer.id);
