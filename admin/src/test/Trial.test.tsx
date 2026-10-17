import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { switchLanguage, t } from './setup';
import Tenant from '../pages/Tenant';
import * as plansApi from '../api/plans';
import * as tenantsApi from '../api/tenants';
import type { TenantDetail, TenantStatus } from '../api/tenants';
import type { PlatformAdmin } from '../api/auth';

vi.mock('../api/plans', async (orig) => ({ ...(await orig<typeof import('../api/plans')>()), list: vi.fn() }));
vi.mock('../api/tenants');

const detail = vi.mocked(tenantsApi.detail);
const extendTrial = vi.mocked(tenantsApi.extendTrial);
const activate = vi.mocked(tenantsApi.activate);

const LIMITS = { users: 5, providers: null, branches: 1, messages_per_month: 500, storage_bytes: null };
const plan = (id: string, name: string) => ({
  id, code: name.toLowerCase(), name, name_ar: name, price_monthly: 0, price_yearly: 0, currency: 'SAR', limits: LIMITS, module_keys: [], is_public: false, sort_order: 0, status: 'active' as const, updated_at: '',
});

const tenant = (status: TenantStatus, extra: Partial<TenantDetail> = {}): TenantDetail => ({
  id: 'org-1', name: 'Al Noor Dental', name_ar: 'عيادة النور', slug: 'al-noor', type: 'dental_clinic', country: 'SA', status, branches: 1, active_users: 2, patients: 3,
  messages_month: 0, storage_bytes: 0, created_at: '2026-09-01T00:00:00Z', last_activity_at: null, email: null, phone: null, currency: 'SAR', timezone: 'Asia/Riyadh',
  locale: 'ar', plan: { id: 'p-clinic', code: 'clinic', name: 'Clinic', name_ar: 'Clinic', limits: LIMITS }, plan_history: [], status_changed_at: null, owners: [],
  status_cause: 'operator', trial_ends_at: null, trial_days_left: null, ...extra,
});

const as = (role: PlatformAdmin['role']): PlatformAdmin => ({ ...owner, role });
const view = (admin = owner) => renderPage(<Tenant />, { route: '/tenants/org-1', path: '/tenants/:id', admin });

/** 028 T062 (contracts/ui.md, P42-P43): Extend trial and Activate on the clinic page, offered by status, cause and role. */
describe('<Tenant> trial actions', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(tenantsApi.statusHistory).mockResolvedValue([]);
    vi.mocked(plansApi.list).mockResolvedValue([plan('p-clinic', 'Clinic'), plan('p-pro', 'Pro')]);
  });

  it.each([
    ['trialing', 'operator', 'platform_owner', true, true],
    ['past_due', 'trial_ended', 'platform_owner', true, true],
    ['suspended', 'trial_ended', 'platform_owner', true, true],
    ['suspended', 'operator', 'platform_owner', false, false],
    ['active', 'operator', 'platform_owner', false, false],
    ['cancelled', 'operator', 'platform_owner', false, false],
    ['trialing', 'operator', 'platform_support', true, false],
    ['trialing', 'operator', 'platform_finance', true, true],
    ['trialing', 'operator', 'platform_viewer', false, false],
  ] as Array<[TenantStatus, 'operator' | 'trial_ended', PlatformAdmin['role'], boolean, boolean]>)('%s (%s) seen by %s: extend %s, activate %s', async (status, cause, role, canExtend, canActivate) => {
    detail.mockResolvedValue(tenant(status, { status_cause: cause }));
    view(as(role));
    await screen.findByRole('heading', { name: 'Al Noor Dental' });
    const extend = screen.queryByRole('button', { name: t('trial.extend') });
    const act = screen.queryByRole('button', { name: t('trial.activate') });
    expect(!!extend).toBe(canExtend);
    expect(!!act).toBe(canActivate);
  });

  it('shows the end of a trial in the header', async () => {
    detail.mockResolvedValue(tenant('trialing', { trial_ends_at: '2026-11-02T10:00:00Z', trial_days_left: 5 }));
    view();
    await screen.findByRole('heading', { name: 'Al Noor Dental' });
    expect(screen.getByText(/Trial ends/)).toBeInTheDocument();
  });

  it('extends with days and a reason, then shows the refreshed clinic', async () => {
    detail.mockResolvedValue(tenant('past_due', { status_cause: 'trial_ended' }));
    extendTrial.mockResolvedValue(tenant('trialing', { trial_ends_at: '2026-12-01T00:00:00Z' }));
    view();
    await screen.findByRole('heading', { name: 'Al Noor Dental' });
    await userEvent.click(screen.getByRole('button', { name: t('trial.extend') }));
    const dialog = screen.getByRole('dialog');
    await userEvent.clear(within(dialog).getByLabelText(t('trial.days')));
    await userEvent.type(within(dialog).getByLabelText(t('trial.days')), '10');
    await userEvent.type(within(dialog).getByLabelText(new RegExp(t('reason.label'))), 'Needs more time');
    await userEvent.click(within(dialog).getByRole('button', { name: t('trial.extend') }));
    await waitFor(() => expect(extendTrial).toHaveBeenCalledWith('org-1', { days: 10 }, 'Needs more time'));
    expect(await screen.findByText(t('statuses.trialing'))).toBeInTheDocument();
  });

  it('will not extend with days out of range or without a reason', async () => {
    detail.mockResolvedValue(tenant('trialing'));
    view();
    await screen.findByRole('heading', { name: 'Al Noor Dental' });
    await userEvent.click(screen.getByRole('button', { name: t('trial.extend') }));
    const dialog = screen.getByRole('dialog');
    await userEvent.clear(within(dialog).getByLabelText(t('trial.days')));
    await userEvent.type(within(dialog).getByLabelText(t('trial.days')), '91');
    await userEvent.click(within(dialog).getByRole('button', { name: t('trial.extend') }));
    expect(await within(dialog).findByText(t('trial.days_invalid'))).toBeInTheDocument();
    await userEvent.clear(within(dialog).getByLabelText(t('trial.days')));
    await userEvent.type(within(dialog).getByLabelText(t('trial.days')), '5');
    await userEvent.click(within(dialog).getByRole('button', { name: t('trial.extend') }));
    expect(await within(dialog).findByText(t('reason.required'))).toBeInTheDocument();
    expect(extendTrial).not.toHaveBeenCalled();
  });

  it('activates on the chosen plan with a reason', async () => {
    detail.mockResolvedValue(tenant('trialing'));
    activate.mockResolvedValue(tenant('active'));
    view();
    await screen.findByRole('heading', { name: 'Al Noor Dental' });
    await userEvent.click(screen.getByRole('button', { name: t('trial.activate') }));
    const dialog = screen.getByRole('dialog');
    const select = await within(dialog).findByLabelText(t('trial.plan'));
    await waitFor(() => expect(select).toHaveValue('p-clinic'));
    await userEvent.selectOptions(select, 'p-pro');
    await userEvent.type(within(dialog).getByLabelText(new RegExp(t('reason.label'))), 'Paid annually');
    await userEvent.click(within(dialog).getByRole('button', { name: t('trial.activate') }));
    await waitFor(() => expect(activate).toHaveBeenCalledWith('org-1', 'p-pro', 'Paid annually'));
    expect(await screen.findByText(t('statuses.active'))).toBeInTheDocument();
  });

  it('works in Arabic', async () => {
    await switchLanguage('ar');
    detail.mockResolvedValue(tenant('trialing'));
    view();
    expect(await screen.findByRole('button', { name: 'تمديد التجربة' })).toBeInTheDocument();
  });
});
