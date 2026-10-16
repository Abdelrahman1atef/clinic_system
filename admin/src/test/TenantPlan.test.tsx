import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { switchLanguage } from './setup';
import PlanLimitsTab from '../components/tenant/PlanLimitsTab';
import * as plansApi from '../api/plans';
import * as tenantsApi from '../api/tenants';
import type { TenantDetail } from '../api/tenants';

vi.mock('../api/plans', async (orig) => ({ ...(await orig<typeof import('../api/plans')>()), list: vi.fn() }));
vi.mock('../api/tenants');

const LIMITS = { users: 5, providers: null, branches: 1, messages_per_month: 500, storage_bytes: null };
const TENANT = {
  id: 'org-1', name: 'Al Noor Dental', name_ar: 'عيادة النور', plan: { id: 'p1', code: 'clinic', name: 'Clinic', name_ar: 'عيادة', limits: LIMITS },
  plan_history: [
    {
      id: 'h1', from_plan_id: 'p0', to_plan_id: 'p1', from_plan: { code: 'starter', name: 'Starter', name_ar: 'مبتدئ' },
      to_plan: { code: 'clinic', name: 'Clinic', name_ar: 'عيادة' }, reason: 'Upgrade agreed', note: null, admin_name: 'Olivia Owner', created_at: '2026-10-10T10:00:00Z',
    },
  ],
} as unknown as TenantDetail;

const LIMITS_DETAIL = (over: Partial<tenantsApi.TenantLimits> = {}): tenantsApi.TenantLimits => ({
  plan: LIMITS,
  effective: LIMITS,
  usage: { users: 5, providers: 1, branches: 0, messages_per_month: 420, storage_bytes: 2_097_152 },
  overrides: [],
  ...over,
});

const planRow = (id: string, code: string, name: string) => ({
  id, code, name, name_ar: name, price_monthly: 0, price_yearly: 0, currency: 'SAR', limits: LIMITS, module_keys: [], is_public: false, sort_order: 0, status: 'active' as const, updated_at: '',
});

/** 028 T043 (§25 P34): the Plan & limits tab shows the plan, its limits and history, and changes the plan with a reason. */
describe('<PlanLimitsTab>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(plansApi.list).mockResolvedValue([planRow('p1', 'clinic', 'Clinic'), planRow('p2', 'multi', 'Multi branch')]);
    vi.mocked(tenantsApi.limits).mockResolvedValue(LIMITS_DETAIL());
    vi.mocked(tenantsApi.setLimitOverride).mockResolvedValue({ limit_key: 'users', value: 8, reason: 'x', ends_at: '2027-01-01T00:00:00Z', set_by: 'a-1' });
    vi.mocked(tenantsApi.removeLimitOverride).mockResolvedValue(undefined);
    vi.mocked(tenantsApi.assignPlan).mockResolvedValue({ plan: { id: 'p2', code: 'multi', name: 'Multi branch', name_ar: 'x' }, history_entry: null });
  });

  it('shows the plan, the limits (Unlimited for null) and the history', async () => {
    renderPage(<PlanLimitsTab tenant={TENANT} onChanged={() => undefined} />);
    await screen.findByTestId('limit-users');
    expect(screen.getAllByText('Clinic').length).toBeGreaterThan(0);
    // Providers and storage have no limit: once in the plan column and once in the column of what applies.
    expect(screen.getAllByText('Unlimited')).toHaveLength(4);
    expect(screen.getByText('Upgrade agreed')).toBeInTheDocument();
    expect(screen.getByText('Starter')).toBeInTheDocument();
  });

  it('changes the plan with a reason, offering every plan except the current one', async () => {
    const onChanged = vi.fn();
    renderPage(<PlanLimitsTab tenant={TENANT} onChanged={onChanged} />);
    await userEvent.click(screen.getByRole('button', { name: 'Change plan' }));
    const dialog = await screen.findByRole('dialog');
    const select = within(dialog).getByLabelText('New plan');
    await waitFor(() => expect(within(select).getByRole('option', { name: /Multi branch/ })).toBeInTheDocument());
    expect(within(select).queryByRole('option', { name: /Clinic \(clinic\)/ })).not.toBeInTheDocument();
    await userEvent.selectOptions(select, 'p2');
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Moved to two branches');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change plan' }));
    await waitFor(() => expect(tenantsApi.assignPlan).toHaveBeenCalledWith('org-1', 'p2', 'Moved to two branches'));
    expect(onChanged).toHaveBeenCalled();
  });

  it('asks for a plan first', async () => {
    renderPage(<PlanLimitsTab tenant={TENANT} onChanged={() => undefined} />);
    await userEvent.click(screen.getByRole('button', { name: 'Change plan' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change plan' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Choose a plan');
    expect(tenantsApi.assignPlan).not.toHaveBeenCalled();
  });

  it('offers no Change plan to a role without tenants:plan', () => {
    renderPage(<PlanLimitsTab tenant={TENANT} onChanged={() => undefined} />, { admin: { ...owner, role: 'platform_support' } });
    expect(screen.queryByRole('button', { name: 'Change plan' })).not.toBeInTheDocument();
  });

  describe('usage and overrides (T054)', () => {
    it('shows a bar per limit with a near and a reached state, and no bar for an unlimited one', async () => {
      renderPage(<PlanLimitsTab tenant={TENANT} onChanged={() => undefined} />);
      const users = await screen.findByTestId('limit-users');
      expect(within(users).getByText('5 of 5')).toBeInTheDocument();
      expect(within(users).getByText('Limit reached')).toBeInTheDocument();
      const messages = screen.getByTestId('limit-messages_per_month');
      expect(within(messages).getByText('420 of 500')).toBeInTheDocument();
      expect(within(messages).getByText('Near the limit')).toBeInTheDocument();
      const branches = screen.getByTestId('limit-branches');
      expect(within(branches).queryByText('Near the limit')).not.toBeInTheDocument();
      const storage = screen.getByTestId('limit-storage_bytes');
      expect(within(storage).getByText('2 MB used, no limit')).toBeInTheDocument();
      expect(within(storage).queryByRole('progressbar')).not.toBeInTheDocument();
    });

    it('shows a live override with its end and reason, and what applies now', async () => {
      vi.mocked(tenantsApi.limits).mockResolvedValue(
        LIMITS_DETAIL({ effective: { ...LIMITS, users: 12 }, overrides: [{ limit_key: 'users', value: 12, reason: 'Pilot extension agreed', ends_at: '2030-05-01T00:00:00Z', set_by: 'a-1' }] })
      );
      renderPage(<PlanLimitsTab tenant={TENANT} onChanged={() => undefined} />);
      const users = await screen.findByTestId('limit-users');
      await waitFor(() => expect(within(users).getByText('Pilot extension agreed')).toBeInTheDocument());
      expect(within(users).getByText(/Override until/)).toBeInTheDocument();
      expect(within(users).getByText('5 of 12')).toBeInTheDocument();
      expect(within(users).getByRole('button', { name: 'Remove override' })).toBeInTheDocument();
    });

    it('sets an override: a value, an end date and a reason', async () => {
      renderPage(<PlanLimitsTab tenant={TENANT} onChanged={() => undefined} />);
      const users = await screen.findByTestId('limit-users');
      await userEvent.click(within(users).getByRole('button', { name: 'Override limit' }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.clear(within(dialog).getByLabelText('Limit'));
      await userEvent.type(within(dialog).getByLabelText('Limit'), '8');
      await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Pilot extension agreed');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Override limit' }));
      await waitFor(() => expect(tenantsApi.setLimitOverride).toHaveBeenCalledWith('org-1', 'users', { value: 8, reason: 'Pilot extension agreed', ends_at: expect.any(String) }));
      expect(tenantsApi.limits).toHaveBeenCalledTimes(2);
    });

    it('sends null for unlimited, and refuses an empty value or a short reason before asking the API', async () => {
      renderPage(<PlanLimitsTab tenant={TENANT} onChanged={() => undefined} />);
      const messages = await screen.findByTestId('limit-messages_per_month');
      await userEvent.click(within(messages).getByRole('button', { name: 'Override limit' }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.clear(within(dialog).getByLabelText('Limit'));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Override limit' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Enter a whole number');
      await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Unlimited' }));
      await userEvent.type(within(dialog).getByLabelText(/Reason/), 'ab');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Override limit' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('at least 3 characters');
      expect(tenantsApi.setLimitOverride).not.toHaveBeenCalled();
      await userEvent.type(within(dialog).getByLabelText(/Reason/), 'c');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Override limit' }));
      await waitFor(() => expect(tenantsApi.setLimitOverride).toHaveBeenCalledWith('org-1', 'messages_per_month', { value: null, reason: 'abc', ends_at: expect.any(String) }));
    });

    it('removes an override with a reason', async () => {
      vi.mocked(tenantsApi.limits).mockResolvedValue(
        LIMITS_DETAIL({ overrides: [{ limit_key: 'users', value: 12, reason: 'Pilot', ends_at: '2030-05-01T00:00:00Z', set_by: 'a-1' }] })
      );
      renderPage(<PlanLimitsTab tenant={TENANT} onChanged={() => undefined} />);
      const users = await screen.findByTestId('limit-users');
      await userEvent.click(await within(users).findByRole('button', { name: 'Remove override' }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Pilot is over');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Remove override' }));
      await waitFor(() => expect(tenantsApi.removeLimitOverride).toHaveBeenCalledWith('org-1', 'users', 'Pilot is over'));
    });

    it('offers no override buttons to a role without tenants:limits', async () => {
      renderPage(<PlanLimitsTab tenant={TENANT} onChanged={() => undefined} />, { admin: { ...owner, role: 'platform_support' } });
      await screen.findByTestId('limit-users');
      expect(screen.queryByRole('button', { name: 'Override limit' })).not.toBeInTheDocument();
    });
  });
});
