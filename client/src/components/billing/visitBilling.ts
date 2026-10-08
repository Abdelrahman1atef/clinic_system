import type { BadgeVariant } from '../ui';
import type { InvoiceStatus, NoChargeReason, VisitBillingState } from '../../api/invoices';
import type { Translate } from './status';

/**
 * MVP v1.17 §12 rule 27 (revised 2026-10-08): a completed visit's billing state on the client — the same order as the server
 * (R3): its live invoice, else its stored no-charge reason, else *Not invoiced*. `undefined` while the invoice is not known.
 */
export const visitBillingState = (
  invoice: { id: string; status: InvoiceStatus } | null | undefined,
  reason: NoChargeReason | null | undefined
): VisitBillingState | undefined => {
  if (invoice === undefined) return undefined;
  if (invoice) return { state: 'invoiced', reason: null, invoice_id: invoice.id, invoice_status: invoice.status };
  return reason ? { state: 'no_charge', reason } : { state: 'not_invoiced', reason: null };
};

/** The board chip of a visit with no invoice: neutral *No charge* / *Covered by plan*, or the warning *Not invoiced*. */
export const billingChip = (state: VisitBillingState, t: Translate): { label: string; variant: BadgeVariant } | null => {
  if (state.state === 'no_charge') return { label: t(state.reason === 'covered_by_plan' ? 'billing.no_charge.covered_chip' : 'billing.no_charge.chip'), variant: 'neutral' };
  if (state.state === 'not_invoiced') return { label: t('billing.no_charge.not_invoiced'), variant: 'warning' };
  return null;
};

/** The visit page's chip: "No charge — free follow-up / covered by plan / waived". */
export const noChargeLabel = (reason: NoChargeReason, t: Translate): string => t('billing.no_charge.visit_chip', { reason: t(`billing.no_charge.reasons.${reason}`) });
