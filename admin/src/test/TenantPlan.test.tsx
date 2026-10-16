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

const planRow = (id: string, code: string, name: string) => ({
  id, code, name, name_ar: name, price_monthly: 0, price_yearly: 0, currency: 'SAR', limits: LIMITS, module_keys: [], is_public: false, sort_order: 0, status: 'active' as const, updated_at: '',
});

/** 028 T043 (§25 P34): the Plan & limits tab shows the plan, its limits and history, and changes the plan with a reason. */
describe('<PlanLimitsTab>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(plansApi.list).mockResolvedValue([planRow('p1', 'clinic', 'Clinic'), planRow('p2', 'multi', 'Multi branch')]);
    vi.mocked(tenantsApi.assignPlan).mockResolvedValue({ plan: { id: 'p2', code: 'multi', name: 'Multi branch', name_ar: 'x' }, history_entry: null });
  });

  it('shows the plan, the limits (Unlimited for null) and the history', () => {
    renderPage(<PlanLimitsTab tenant={TENANT} onChanged={() => undefined} />);
    expect(screen.getAllByText('Clinic').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Unlimited')).toHaveLength(2);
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
});
