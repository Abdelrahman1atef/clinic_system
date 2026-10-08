import { describe, it, expect } from 'vitest';
import { billingChip, noChargeLabel, visitBillingState } from '../../../components/billing/visitBilling';
import { cancellationReasonText } from '../../../components/billing/status';

const t = (key: string, options?: Record<string, unknown>) => (options ? `${key}:${JSON.stringify(options)}` : key);

/** MVP v1.17 §12 rule 27 (R3): the client derives a completed visit's billing state in the server's order. */
describe('visit billing state', () => {
  it('the live invoice wins, then the stored reason, else not invoiced; unknown while the invoice is not known', () => {
    expect(visitBillingState({ id: 'i1', status: 'draft' }, 'free_follow_up')).toEqual({ state: 'invoiced', reason: null, invoice_id: 'i1', invoice_status: 'draft' });
    expect(visitBillingState(null, 'covered_by_plan')).toEqual({ state: 'no_charge', reason: 'covered_by_plan' });
    expect(visitBillingState(null, null)).toEqual({ state: 'not_invoiced', reason: null });
    expect(visitBillingState(null, undefined)).toEqual({ state: 'not_invoiced', reason: null });
    expect(visitBillingState(undefined, 'waived')).toBeUndefined();
  });

  it('chips: neutral No charge / Covered by plan, warning Not invoiced, none for an invoiced visit', () => {
    expect(billingChip({ state: 'no_charge', reason: 'free_follow_up' }, t)).toEqual({ label: 'billing.no_charge.chip', variant: 'neutral' });
    expect(billingChip({ state: 'no_charge', reason: 'covered_by_plan' }, t)).toEqual({ label: 'billing.no_charge.covered_chip', variant: 'neutral' });
    expect(billingChip({ state: 'not_invoiced', reason: null }, t)).toEqual({ label: 'billing.no_charge.not_invoiced', variant: 'warning' });
    expect(billingChip({ state: 'invoiced', reason: null }, t)).toBeNull();
    expect(noChargeLabel('waived', t)).toBe('billing.no_charge.visit_chip:{"reason":"billing.no_charge.reasons.waived"}');
  });

  it('translates the system cancellation keys and shows a typed reason as it is', () => {
    expect(cancellationReasonText('invoice.nothing_to_bill', t)).toBe('invoice.nothing_to_bill:{"defaultValue":"invoice.nothing_to_bill"}');
    expect(cancellationReasonText('Entered twice', t)).toBe('Entered twice');
    expect(cancellationReasonText(null, t)).toBe('');
  });
});
