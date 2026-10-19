import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { switchLanguage } from './setup';
import Subscriptions from '../pages/Subscriptions';
import Subscription from '../pages/Subscription';
import PlatformInvoice from '../pages/PlatformInvoice';
import Revenue from '../pages/Revenue';
import SubscriptionTab from '../components/tenant/SubscriptionTab';
import * as billingApi from '../api/billing';
import * as plansApi from '../api/plans';
import { NAV_ITEMS } from '../layout/navigation';
import { roleCan } from '../permissions';

vi.mock('../api/billing', async (importOriginal) => {
  const original = await importOriginal<typeof import('../api/billing')>();
  return {
    ...original,
    subscriptions: vi.fn(), subscription: vi.fn(), changePlan: vi.fn(), retry: vi.fn(), setBankTransfer: vi.fn(), invoices: vi.fn(), invoice: vi.fn(),
    markPaid: vi.fn(), voidInvoice: vi.fn(), resend: vi.fn(), retryEInvoice: vi.fn(), refund: vi.fn(), revenue: vi.fn(), revenueCsv: vi.fn(),
  };
});
vi.mock('../api/plans');

const finance = { ...owner, id: 'f-1', role: 'platform_finance' as const };
const viewer = { ...owner, id: 'v-1', role: 'platform_viewer' as const };
const plan = { id: 'p1', code: 'clinic', name: 'Clinic', name_ar: 'العيادة' };
const org = { id: 'o1', name: 'Smile Clinic', name_ar: null };

const row = (over: Partial<billingApi.SubscriptionRow> = {}): billingApi.SubscriptionRow => ({
  id: 's1', organization: org, plan, cycle: 'yearly', method: 'bank_transfer', status: 'active', current_period_end: '2027-10-19T00:00:00.000Z',
  cancel_at_period_end: false, past_due_since: null, retry_count: 0, next_retry_at: null, hard_declined: false, mrr: '249.17', ...over,
});
const payment: billingApi.PaymentRow = {
  id: 'pay1', invoice_id: 'i1', amount: '3438.50', method: 'bank_transfer', status: 'succeeded', provider: null, attempt: 1, decline_code: null, decline_kind: null,
  transfer_reference: 'SNB-1', refunded_amount: '0.00', received_at: '2026-10-19T00:00:00.000Z', created_at: '2026-10-19T00:00:00.000Z',
};
const detail = (over: Partial<billingApi.SubscriptionDetail> = {}): billingApi.SubscriptionDetail => ({
  ...row(), current_period_start: '2026-10-19T00:00:00.000Z', scheduled_plan: null, scheduled_cycle: null, canceled_at: null, first_paid_at: null, payment_method: null,
  events: [{ id: 'e1', kind: 'activated', from_status: 'incomplete', to_status: 'active', actor: 'operator', data: {}, created_at: '2026-10-19T00:00:00.000Z' }],
  invoices: [{ id: 'i1', number: 'PINV-2026-00001', kind: 'subscription', status: 'paid', total: '3438.50', issue_date: '2026-10-19T00:00:00.000Z', due_date: null, einvoice_status: 'reported' }],
  payments: [payment],
  ...over,
});

/** 032 T019/T022 (contracts/ui.md *Subscriptions*, *Platform invoices*, *Revenue*): the console's billing screens. */
describe('console billing', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(plansApi.list).mockResolvedValue([{ ...plan, status: 'active' }] as never);
  });

  it('lists subscriptions with plan, status, method, renewal and MRR', async () => {
    vi.mocked(billingApi.subscriptions).mockResolvedValue({ items: [row(), row({ id: 's2', status: 'past_due', method: 'card', retry_count: 2, organization: { id: 'o2', name: 'Bright Teeth', name_ar: null } })], total: 2 });
    renderPage(<Subscriptions />, { admin: viewer, route: '/subscriptions', path: '/subscriptions' });
    expect(await screen.findByRole('link', { name: 'Smile Clinic' })).toHaveAttribute('href', '/subscriptions/s1');
    expect(screen.getByText('2 retries')).toBeInTheDocument();
    expect(screen.getAllByText('Bank transfer').length).toBeGreaterThan(0);
  });

  it('refunds part of a payment with a reason (finance)', async () => {
    vi.mocked(billingApi.subscription).mockResolvedValue(detail());
    vi.mocked(billingApi.refund).mockResolvedValue({ credit_note_id: 'cn1', number: 'PCN-2026-00001', refunded: '1000.00' });
    renderPage(<Subscription />, { admin: finance, route: '/subscriptions/s1', path: '/subscriptions/:id' });
    await userEvent.click(await screen.findByRole('button', { name: 'Refund' }));
    const dialog = await screen.findByRole('dialog');
    const amount = within(dialog).getByLabelText('Amount');
    await userEvent.clear(amount);
    await userEvent.type(amount, '1000');
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Goodwill credit');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Refund' }));
    expect(billingApi.refund).toHaveBeenCalledWith('pay1', { amount: '1000', reason: 'Goodwill credit' });
    expect(await screen.findByText('Refunded — credit note PCN-2026-00001.')).toBeInTheDocument();
  });

  it('shows no change actions to viewers', async () => {
    vi.mocked(billingApi.subscription).mockResolvedValue(detail());
    renderPage(<Subscription />, { admin: viewer, route: '/subscriptions/s1', path: '/subscriptions/:id' });
    expect(await screen.findByText('PINV-2026-00001')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change plan' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Refund' })).toBeNull();
  });

  it('marks an open bank-transfer invoice paid with its reference', async () => {
    vi.mocked(billingApi.invoice).mockResolvedValue({
      id: 'i2', number: 'PINV-2026-00002', kind: 'subscription', status: 'issued', issue_date: '2026-10-19T00:00:00.000Z', due_date: '2026-11-02T00:00:00.000Z', total: '3438.50',
      amount_paid: '0.00', einvoice_type: 'simplified', einvoice_status: 'reported', einvoice_message: null, subscription_id: 's1', organization: org, organization_id: 'o1',
      period_start: null, period_end: null, subtotal: '2990.00', vat_rate: '15', vat_amount: '448.50', paid_at: null, void_reason: null, seller: {}, buyer: {},
      einvoice_uuid: 'u-1', einvoice_icv: '7', lines: [{ id: 'l1', description: 'Clinic plan — yearly', description_ar: 'باقة العيادة', quantity: '1', unit_amount: '2990.00', amount: '2990.00' }],
      payments: [], credit_notes: [],
    });
    vi.mocked(billingApi.markPaid).mockResolvedValue({ payment_id: 'pay2' });
    renderPage(<PlatformInvoice />, { admin: finance, route: '/platform-invoices/i2', path: '/platform-invoices/:id' });
    // A reported (shared) invoice cannot be voided — only a credit note corrects it.
    expect(await screen.findByRole('button', { name: 'Mark paid' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Void' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Mark paid' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Transfer reference'), 'SNB-778812');
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Transfer received');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark paid' }));
    expect(billingApi.markPaid).toHaveBeenCalledWith('i2', { reference: 'SNB-778812', reason: 'Transfer received' });
  });

  it('sets a bank-transfer subscription from the clinic tab', async () => {
    vi.mocked(billingApi.subscriptions).mockResolvedValue({ items: [], total: 0 });
    vi.mocked(billingApi.setBankTransfer).mockResolvedValue({ subscription_id: 's9', invoice_id: 'i9' });
    renderPage(<SubscriptionTab tenantId="o1" />, { admin: finance });
    expect(await screen.findByText('This clinic has no subscription.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Set bank transfer' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: 'Clinic' });
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Signed yearly contract');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Set bank transfer' }));
    expect(billingApi.setBankTransfer).toHaveBeenCalledWith('o1', { plan_id: 'p1', cycle: 'yearly', reason: 'Signed yearly contract' });
  });

  it('shows the latest month as figures and every month with what was invoiced', async () => {
    const month = (m: string, mrr: string): billingApi.RevenueMonth => ({
      month: m, mrr, arr: String(Number(mrr) * 12), arpa: mrr, paying: 1, new: '0.00', expansion: '0.00', contraction: '0.00', churn: '0.00', reactivation: '0.00',
      net_new: '0.00', logo_churn: null, revenue_churn: null, trials_ended: 2, trials_converted: 1, trial_conversion: 0.5, invoiced: '798.00',
    });
    vi.mocked(billingApi.revenue).mockResolvedValue({ months: [month('2026-09', '299.00'), month('2026-10', '798.00')], by_plan: [{ plan, mrr: '798.00', paying: 2 }] });
    renderPage(<Revenue />, { admin: finance, route: '/revenue', path: '/revenue' });
    expect(await screen.findByText('2026-10')).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument();
    expect(screen.getAllByText('2 / 1')).toHaveLength(2);
  });

  it('puts Subscriptions, Invoices and Revenue under Commerce with their permissions', () => {
    const items = Object.fromEntries(NAV_ITEMS.map((i) => [i.to, i]));
    expect(items['/subscriptions']).toMatchObject({ permission: 'billing:read', group: 'commerce' });
    expect(items['/platform-invoices']).toMatchObject({ permission: 'billing:read', group: 'commerce' });
    expect(items['/revenue']).toMatchObject({ permission: 'revenue:read', group: 'commerce' });
    expect(roleCan('platform_viewer', 'billing:read')).toBe(true);
    expect(roleCan('platform_viewer', 'revenue:read')).toBe(false);
    expect(roleCan('platform_support', 'billing:write')).toBe(false);
    expect(roleCan('platform_finance', 'billing:refund')).toBe(true);
  });
});
