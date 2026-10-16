import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { t } from './setup';
import Tenant from '../pages/Tenant';
import * as tenantsApi from '../api/tenants';
import type { PlatformAdmin } from '../api/auth';
import type { TenantDetail } from '../api/tenants';

vi.mock('../api/tenants');

const TENANT: TenantDetail = {
  id: 'org-1', name: 'Al Noor Dental', name_ar: 'عيادة النور', slug: 'al-noor', type: 'dental_clinic', country: 'SA', status: 'active', branches: 1, active_users: 3,
  patients: 10, messages_month: 0, storage_bytes: 0, created_at: '2026-09-01T00:00:00Z', last_activity_at: null, email: null, phone: null, currency: 'SAR', timezone: 'Asia/Riyadh',
  locale: 'ar', plan: null, plan_history: [], status_changed_at: null, owners: [],
};

const finance: PlatformAdmin = { ...owner, id: 'a-2', role: 'platform_finance' };

const members = [
  { id: 'u1', name: 'Olga Owner', email: 'olga@al-noor.test', roles: ['owner'], status: 'active', last_login_at: null, locked: false, factor: 'on' as const },
  { id: 'u2', name: 'Dan Doctor', email: 'dan@al-noor.test', roles: ['doctor'], status: 'active', last_login_at: null, locked: false, factor: 'off' as const },
  { id: 'u3', name: 'Ada Admin', email: 'ada@al-noor.test', roles: ['admin'], status: 'active', last_login_at: null, locked: false, factor: 'required' as const },
];

/** 028 (FR-035): the clinic's Staff tab shows each member's factor and lets support or an owner reset it with a reason. */
describe('<Tenant> staff second factor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(tenantsApi.detail).mockResolvedValue(TENANT);
    vi.mocked(tenantsApi.statusHistory).mockResolvedValue([]);
    vi.mocked(tenantsApi.staff).mockResolvedValue({ by_role: { owner: 1, doctor: 1, admin: 1 }, items: members });
    vi.mocked(tenantsApi.resetStaffFactor).mockResolvedValue(undefined);
  });

  const openStaff = async (admin: PlatformAdmin = owner) => {
    renderPage(<Tenant />, { route: '/tenants/org-1', path: '/tenants/:id', admin });
    await screen.findByRole('heading', { name: 'Al Noor Dental' });
    await userEvent.click(screen.getByRole('tab', { name: t('tenant.tabs.staff') }));
    await screen.findByRole('row', { name: /Dan Doctor/ });
  };

  it('shows on, off and required per member and offers the reset only where a factor is on', async () => {
    await openStaff();
    expect(within(screen.getByRole('row', { name: /Olga Owner/ })).getByText(t('tenant.factor_states.on'))).toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /Dan Doctor/ })).getByText(t('tenant.factor_states.off'))).toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /Ada Admin/ })).getByText(t('tenant.factor_states.required'))).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: new RegExp(t('tenant.reset_factor')) })).toHaveLength(1);
  });

  it('asks for a reason, then resets and reloads the list', async () => {
    await openStaff();
    await userEvent.click(screen.getByRole('button', { name: `${t('tenant.reset_factor')}: Olga Owner` }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: t('tenant.reset_factor') }));
    expect(tenantsApi.resetStaffFactor).not.toHaveBeenCalled();

    await userEvent.type(within(dialog).getByRole('textbox'), 'Phone lost; identity checked by video call');
    await userEvent.click(within(dialog).getByRole('button', { name: t('tenant.reset_factor') }));
    await waitFor(() => expect(tenantsApi.resetStaffFactor).toHaveBeenCalledWith('org-1', 'u1', 'Phone lost; identity checked by video call'));
    await waitFor(() => expect(tenantsApi.staff).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(t('tenant.reset_factor_done'))).toBeInTheDocument();
  });

  it('hides the action from a role without the permission', async () => {
    await openStaff(finance);
    expect(screen.queryByRole('button', { name: new RegExp(t('tenant.reset_factor')) })).not.toBeInTheDocument();
  });
});
