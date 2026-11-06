import type { InvoicePayment } from '../../api/invoices';
import { fromMinor, minorDigits, toMinor } from '../../utils/currencyUnits';

/**
 * 062 FR-011: what the patient still owed on the invoice right after one payment - the live balance with every LATER movement put back (a later payment raises what was
 * owed then, a later refund lowers it). The invoice's payments come oldest first (created order), so "later" is the rows after this one. Credit notes are not put back:
 * a note issued after the payment still lowers this figure (the receipt then shows the balance net of it), which is why the receipt prints the figure as *balance after
 * this payment* and not as the invoice's history. `null` when the payment is not among the invoice's rows (the caller then prints no balance line of its own).
 */
export const balanceAfterPayment = (invoice: { currency: string; patient_balance: string; payments: readonly Pick<InvoicePayment, 'id' | 'kind' | 'amount'>[] }, paymentId: string): string | null => {
  const at = invoice.payments.findIndex((p) => p.id === paymentId);
  if (at < 0) return null;
  const digits = minorDigits(invoice.currency);
  const later = invoice.payments.slice(at + 1).reduce((sum, p) => sum + (p.kind === 'refund' ? -1 : 1) * toMinor(p.amount, digits), 0);
  return fromMinor(toMinor(invoice.patient_balance, digits) + later, digits);
};
