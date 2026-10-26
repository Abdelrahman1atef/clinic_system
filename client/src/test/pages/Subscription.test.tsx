import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Subscription from '../../pages/Subscription';
import * as subscriptionApi from '../../api/subscription';
import * as status from '../../components/subscription/status';
import { renderPage } from '../render';
import { switchLanguage, t } from '../setup';
import { adminUser } from '../mocks/api';
import { NAV_SECTIONS } from '../../layout/navigation';
import { ApiError } from '../../api/client';

vi.mock('../../api/subscription', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../api/subscription')>();
  return {
    ...original,
    get: vi.fn(), checkout: vi.fn(), pay: vi.fn(), paymentStatus: vi.fn(), previewChange: vi.fn(), change: vi.fn(),
    unschedule: vi.fn(), cancel: vi.fn(), resume: vi.fn(), cardSetup: vi.fn(), invoice: vi.fn(),
  };
});
vi.mock('../../components/subscription/status', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../components/subscription/status')>();
  return { ...original, goToGateway: vi.fn() };
});

const amount = (subtotal: string, vat: string, total: string) => ({ subtotal, vat, total });
const plans: subscriptionApi.PlanOption[] = [
  { id: 'p-clinic', code: 'clinic', name: 'Clinic', name_ar: 'العيادة', monthly: amount('299.00', '44.85', '343.85'), yearly: amount('2990.00', '448.50', '3438.50') },
  { id: 'p-pro', code: 'pro', name: 'Pro', name_ar: 'المتقدمة', monthly: amount('499.00', '74.85', '573.85'), yearly: amount('4990.00', '748.50', '5738.50') },
];
const base: subscriptionApi.SubscriptionOverview = {
  subscription: null,
  organization: { status: 'trialing', status_cause: 'operator', trial_ends_at: '2026-10-25T00:00:00.000Z', trial_days_left: 6 },
  payment_method: null,
  plans,
  open_invoice: null,
  invoices: [],
  gateway: 'sandbox',
};
const active = (over: Partial<subscriptionApi.SubscriptionInfo> = {}): subscriptionApi.SubscriptionOverview => ({
  ...base,
  organization: { ...base.organization, status: 'active', trial_days_left: null },
  payment_method: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2028, saved_at: '2026-10-19T09:00:00.000Z' },
  subscription: {
    id: 's1', status: 'active', cycle: 'monthly', method: 'card', plan: plans[0], current_period_start: '2026-10-19T09:00:00.000Z', current_period_end: '2026-11-19T09:00:00.000Z',
    cancel_at_period_end: false, scheduled_change: null, next_amount: plans[0].monthly, past_due_since: null, grace_ends_at: null, next_retry_at: null, hard_declined: false, ...over,
  },
  invoices: [{ id: 'i1', number: 'PINV-2026-00001', kind: 'subscription', issue_date: '2026-10-19T09:00:00.000Z', due_date: null, total: '343.85', status: 'paid', einvoice_status: 'reported', downloadable: true }],
});

const owner = { ...adminUser, permissions: [...adminUser.permissions, 'subscription:read', 'subscription:manage'] };
const render = (route = '/admin/subscription') => renderPage(<Subscription />, { route, path: '/admin/subscription', user: owner });

/** 032 T015/T017 (MVP v1.27 §25 part 3, contracts/ui.md *Subscription*): the Owner's subscription page. */
describe('<Subscription>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(subscriptionApi.get).mockReset().mockResolvedValue(base);
    for (const fn of [subscriptionApi.checkout, subscriptionApi.pay, subscriptionApi.paymentStatus, subscriptionApi.previewChange, subscriptionApi.change, subscriptionApi.cancel, subscriptionApi.cardSetup]) vi.mocked(fn).mockReset();
    vi.mocked(status.goToGateway).mockReset();
  });

  it('shows a trialing clinic the plans with VAT and sends a choice to the gateway page in one click', async () => {
    vi.mocked(subscriptionApi.checkout).mockResolvedValue({ checkout_url: 'https://pay.example/cs_1', payment_id: 'pay1' });
    render();
    expect(await screen.findByText(t('subscription.trialing', { count: 6 }))).toBeInTheDocument();
    const card = screen.getByTestId('plan-clinic');
    expect(within(card).getByText(/343\.85/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: t('subscription.cycle.yearly') }));
    expect(within(card).getByText(/3,438\.50/)).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: t('subscription.subscribe') }));
    expect(subscriptionApi.checkout).toHaveBeenCalledWith({ plan_id: 'p-clinic', cycle: 'yearly' });
    expect(status.goToGateway).toHaveBeenCalledWith('https://pay.example/cs_1');
  });

  // The gateway sends the Owner back with the payment's id (a UUID — the API's `/subscription/payments/:id` checks it).
  const PAYMENT_ID = '7d0b3a52-1c1e-4b8e-9a43-2f6f0c9d5e11';

  it('confirms a payment on the way back from the gateway', async () => {
    vi.mocked(subscriptionApi.paymentStatus).mockResolvedValue({ status: 'succeeded', decline_kind: null });
    vi.mocked(subscriptionApi.get).mockResolvedValue(active());
    render(`/admin/subscription?payment=${PAYMENT_ID}`);
    expect(await screen.findByText(t('subscription.return_payment_succeeded'))).toBeInTheDocument();
    expect(subscriptionApi.paymentStatus).toHaveBeenCalledWith(PAYMENT_ID);
    expect(await screen.findByText(/Visa ending in 4242/)).toBeInTheDocument();
  });

  it('shows the declined result', async () => {
    vi.mocked(subscriptionApi.paymentStatus).mockResolvedValue({ status: 'failed', decline_kind: 'hard' });
    render(`/admin/subscription?payment=${PAYMENT_ID}`);
    expect(await screen.findByText(t('subscription.return_failed_hard'))).toBeInTheDocument();
  });

  // Audit 2026-10-19 (P3): `?payment=` went into the API path as it was — `../../users` walked to another endpoint.
  it.each(['../../users', '..%2F..%2Fusers', 'pay1', `${PAYMENT_ID}/../x`])('ignores a payment parameter that is not an id (%s) and never polls it', async (value) => {
    render(`/admin/subscription?payment=${value}`);
    expect(await screen.findByText(t('subscription.trialing', { count: 6 }))).toBeInTheDocument();
    expect(subscriptionApi.paymentStatus).not.toHaveBeenCalled();
    expect(screen.queryByText(t('subscription.return_payment_waiting'))).toBeNull();
  });

  it('offers Pay now with the open amount when a payment failed', async () => {
    vi.mocked(subscriptionApi.get).mockResolvedValue({
      ...active({ status: 'past_due', past_due_since: '2026-11-19T09:00:00.000Z', next_retry_at: '2026-11-20T09:00:00.000Z', grace_ends_at: '2026-12-03T09:00:00.000Z' }),
      open_invoice: { id: 'i2', number: 'PINV-2026-00002', total: '343.85', due_date: null },
    });
    vi.mocked(subscriptionApi.pay).mockResolvedValue({ checkout_url: 'https://pay.example/cs_2', payment_id: 'pay2' });
    render();
    await userEvent.click(await screen.findByRole('button', { name: /Pay now/ }));
    expect(subscriptionApi.pay).toHaveBeenCalled();
    expect(status.goToGateway).toHaveBeenCalledWith('https://pay.example/cs_2');
  });

  // 044 (MVP v1.42 rule B5; audit FIN-01): a payment already received is applied by the server — the page shows why
  // nothing opened and reads the subscription again, now active.
  it('reads the subscription again when Pay now finds the payment already received', async () => {
    const pastDue = {
      ...active({ status: 'past_due', past_due_since: '2026-11-19T09:00:00.000Z', next_retry_at: '2026-11-20T09:00:00.000Z', grace_ends_at: '2026-12-03T09:00:00.000Z' }),
      open_invoice: { id: 'i2', number: 'PINV-2026-00002', total: '343.85', due_date: null },
    };
    vi.mocked(subscriptionApi.get).mockResolvedValueOnce(pastDue).mockResolvedValue(active());
    vi.mocked(subscriptionApi.pay).mockRejectedValue(new ApiError(409, 'A payment for this invoice was already received.'));
    render();
    await userEvent.click(await screen.findByRole('button', { name: /Pay now/ }));
    expect(await screen.findByText('A payment for this invoice was already received.')).toBeInTheDocument();
    expect(status.goToGateway).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('button', { name: /Pay now/ })).not.toBeInTheDocument());
    expect(subscriptionApi.get).toHaveBeenCalledTimes(2);
  });

  it('previews an upgrade with its prorated charge and applies it', async () => {
    vi.mocked(subscriptionApi.get).mockResolvedValue(active());
    vi.mocked(subscriptionApi.previewChange).mockResolvedValue({ kind: 'upgrade', effective: 'now', amount_due: amount('100.00', '15.00', '115.00'), over_limits: [] });
    vi.mocked(subscriptionApi.change).mockResolvedValue(active({ plan: plans[1] }));
    render();
    await userEvent.click(await screen.findByRole('button', { name: t('subscription.change_plan') }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByLabelText(t('subscription.plan'), { selector: 'select' }), 'p-pro');
    expect(await within(dialog).findByText(/115\.00/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('subscription.upgrade_now') }));
    expect(subscriptionApi.change).toHaveBeenCalledWith({ plan_id: 'p-pro', cycle: 'monthly' });
  });

  it('warns about limits a smaller plan does not cover', async () => {
    vi.mocked(subscriptionApi.get).mockResolvedValue(active({ plan: plans[1] }));
    vi.mocked(subscriptionApi.previewChange).mockResolvedValue({ kind: 'downgrade', effective: 'renewal', amount_due: null, over_limits: [{ limit: 'users', allowed: 3, used: 5 }] });
    render();
    await userEvent.click(await screen.findByRole('button', { name: t('subscription.change_plan') }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(t('subscription.renewal_preview'))).toBeInTheDocument();
    expect(within(dialog).getByText(/5 in use, plan allows 3/)).toBeInTheDocument();
  });

  it('cancels at the period end after a confirmation', async () => {
    vi.mocked(subscriptionApi.get).mockResolvedValue(active());
    vi.mocked(subscriptionApi.cancel).mockResolvedValue(active({ cancel_at_period_end: true }));
    render();
    await userEvent.click(await screen.findByRole('button', { name: t('subscription.cancel') }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: t('subscription.cancel_confirm') }));
    expect(subscriptionApi.cancel).toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: t('subscription.resume') })).toBeInTheDocument();
  });

  it('lists the invoices with a PDF download and holds back one being cleared', async () => {
    vi.mocked(subscriptionApi.get).mockResolvedValue({
      ...active(),
      invoices: [...active().invoices, { id: 'i3', number: 'PINV-2026-00003', kind: 'proration', issue_date: '2026-10-20T09:00:00.000Z', due_date: null, total: '115.00', status: 'paid', einvoice_status: 'pending', downloadable: false }],
    });
    render();
    expect(await screen.findByText('PINV-2026-00001')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('subscription.download_invoice', { number: 'PINV-2026-00001' }) })).toBeInTheDocument();
    expect(screen.getByText(t('subscription.being_cleared'))).toBeInTheDocument();
  });

  it('is in the Administration menu for Subscription Read only', () => {
    expect(NAV_SECTIONS.flatMap((s) => s.items).find((i) => i.to === '/admin/subscription')?.permissions).toEqual(['subscription:read']);
  });
});
