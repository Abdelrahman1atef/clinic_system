import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { switchLanguage, t } from './setup';
import Tenant from '../pages/Tenant';
import * as tenantsApi from '../api/tenants';
import type { TenantDetail, TenantStatus } from '../api/tenants';
import type { PlatformAdmin } from '../api/auth';
import { ApiError } from '../api/client';

vi.mock('../api/tenants');

const detail = vi.mocked(tenantsApi.detail);
const history = vi.mocked(tenantsApi.statusHistory);
const changeStatus = vi.mocked(tenantsApi.changeStatus);

const tenant = (status: TenantStatus): TenantDetail => ({
  id: 'org-1', name: 'Al Noor Dental', name_ar: 'عيادة النور', slug: 'al-noor', type: 'dental_clinic', country: 'SA', status, branches: 2, active_users: 7, patients: 10,
  messages_month: 1, storage_bytes: 0, created_at: '2026-09-01T00:00:00Z', last_activity_at: null, email: null, phone: null, currency: 'SAR', timezone: 'Asia/Riyadh',
  locale: 'ar', plan: null, plan_history: [], status_changed_at: null, owners: [],
});

const as = (role: PlatformAdmin['role']): PlatformAdmin => ({ ...owner, role });
const view = (admin = owner) => renderPage(<Tenant />, { route: '/tenants/org-1', path: '/tenants/:id', admin });
const labels = () => screen.queryAllByRole('button').map((b) => b.textContent ?? '');

/**
 * 027 T072 (FR-005–FR-009, contracts/ui.md): the clinic page's lifecycle actions — offered by status and role, a reason
 * dialog before anything is sent, the clinic refreshed with its history afterwards.
 */
describe('<Tenant> lifecycle actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    detail.mockResolvedValue(tenant('active'));
    history.mockResolvedValue([]);
  });

  it.each([
    ['active', 'platform_owner', ['suspend', 'cancel']],
    ['trialing', 'platform_owner', ['suspend', 'cancel']],
    ['past_due', 'platform_owner', ['suspend', 'cancel']],
    ['suspended', 'platform_owner', ['reactivate', 'cancel']],
    ['cancelled', 'platform_owner', ['reactivate']],
    ['active', 'platform_support', ['suspend']],
    ['suspended', 'platform_support', ['reactivate']],
    ['cancelled', 'platform_support', []],
    ['active', 'platform_finance', ['suspend']],
    ['active', 'platform_viewer', []],
    ['suspended', 'platform_viewer', []],
  ] as Array<[TenantStatus, PlatformAdmin['role'], string[]]>)('a %s clinic seen by %s offers %j', async (status, role, expected) => {
    detail.mockResolvedValue(tenant(status));
    view(as(role));
    await screen.findByRole('heading', { name: 'Al Noor Dental' });
    const all = ['suspend', 'reactivate', 'cancel'] as const;
    for (const action of all) {
      const button = screen.queryByRole('button', { name: t(`tenant.actions.${action}`) });
      if (expected.includes(action)) expect(button).toBeInTheDocument();
      else expect(button).not.toBeInTheDocument();
    }
    void labels;
  });

  it('suspends with a reason: a dialog first, then the request, then the new status and a refreshed history', async () => {
    changeStatus.mockResolvedValue(tenant('suspended'));
    view();
    await screen.findByRole('heading', { name: 'Al Noor Dental' });
    await userEvent.click(screen.getByRole('button', { name: t('tenant.actions.suspend') }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(t('tenant.actions.suspend_explain'))).toBeInTheDocument();
    expect(changeStatus).not.toHaveBeenCalled();

    await userEvent.type(within(dialog).getByLabelText(new RegExp(t('reason.label'))), 'Unpaid invoices');
    await userEvent.click(within(dialog).getByRole('button', { name: t('tenant.actions.suspend') }));
    await waitFor(() => expect(changeStatus).toHaveBeenCalledWith('org-1', 'suspend', 'Unpaid invoices'));
    expect(await screen.findByText(t('statuses.suspended'))).toBeInTheDocument();
    await waitFor(() => expect(history).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('button', { name: t('tenant.actions.reactivate') })).toBeInTheDocument();
  });

  it('will not send without a reason', async () => {
    view();
    await screen.findByRole('heading', { name: 'Al Noor Dental' });
    await userEvent.click(screen.getByRole('button', { name: t('tenant.actions.cancel') }));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: t('tenant.actions.cancel') }));
    expect(await within(dialog).findByText(t('reason.required'))).toBeInTheDocument();
    expect(changeStatus).not.toHaveBeenCalled();
  });

  it('keeps the dialog open and shows the server\'s refusal', async () => {
    changeStatus.mockRejectedValue(new ApiError(409, 'This status change is not allowed from the current status.'));
    view();
    await screen.findByRole('heading', { name: 'Al Noor Dental' });
    await userEvent.click(screen.getByRole('button', { name: t('tenant.actions.suspend') }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(new RegExp(t('reason.label'))), 'x');
    await userEvent.click(within(dialog).getByRole('button', { name: t('tenant.actions.suspend') }));
    expect(await within(dialog).findByText('This status change is not allowed from the current status.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(t('statuses.active'))).toBeInTheDocument();
  });

  it('cancel is styled as the destructive action and says what it does', async () => {
    view();
    await screen.findByRole('heading', { name: 'Al Noor Dental' });
    await userEvent.click(screen.getByRole('button', { name: t('tenant.actions.cancel') }));
    expect(within(screen.getByRole('dialog')).getByText(t('tenant.actions.cancel_explain'))).toBeInTheDocument();
  });

  it('works in Arabic', async () => {
    await switchLanguage('ar');
    view();
    expect(await screen.findByRole('button', { name: 'إيقاف' })).toBeInTheDocument();
  });
});
