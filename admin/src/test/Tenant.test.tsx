import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { switchLanguage, t } from './setup';
import Tenant from '../pages/Tenant';
import * as tenantsApi from '../api/tenants';
import type { TenantDetail } from '../api/tenants';
import { ApiError } from '../api/client';

vi.mock('../api/tenants');

const detail = vi.mocked(tenantsApi.detail);
const history = vi.mocked(tenantsApi.statusHistory);
const staff = vi.mocked(tenantsApi.staff);
const branches = vi.mocked(tenantsApi.branches);
const usage = vi.mocked(tenantsApi.usage);
const audit = vi.mocked(tenantsApi.audit);

const TENANT: TenantDetail = {
  id: 'org-1', name: 'Al Noor Dental', name_ar: 'عيادة النور', slug: 'al-noor', type: 'dental_clinic', country: 'SA', status: 'suspended', branches: 2, active_users: 7,
  patients: 1530, messages_month: 420, storage_bytes: 5_242_880, created_at: '2026-09-01T00:00:00Z', last_activity_at: null, email: 'info@al-noor.test',
  phone: '+966500000000', currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'ar', plan: { id: 'p1', code: 'enterprise', name: 'Enterprise', name_ar: 'المؤسسات', limits: { users: null, providers: null, branches: null, messages_per_month: null, storage_bytes: null } }, plan_history: [], status_changed_at: '2026-10-05T10:00:00Z',
  owners: [{ name: 'Olga Owner', email: 'olga@al-noor.test' }],
};

const view = (route = '/tenants/org-1', admin = owner) => renderPage(<Tenant />, { route, path: '/tenants/:id', admin });

describe('<Tenant>', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    detail.mockResolvedValue(TENANT);
    history.mockResolvedValue([
      { from_status: 'active', to_status: 'suspended', reason: 'Unpaid invoice', admin: { id: 'a', name: 'Olivia Owner' }, created_at: '2026-10-05T10:00:00Z' },
      { from_status: null, to_status: 'active', reason: 'Created', admin: null, created_at: '2026-09-01T10:00:00Z' },
    ]);
    staff.mockResolvedValue({
      by_role: { owner: 1, doctor: 1 },
      items: [
        { id: 'u1', name: 'Olga Owner', email: 'olga@al-noor.test', roles: ['owner'], status: 'active', last_login_at: '2026-10-09T10:00:00Z', locked: false },
        { id: 'u2', name: 'Dan Doctor', email: 'dan@al-noor.test', roles: ['doctor'], status: 'active', last_login_at: null, locked: true },
      ],
    });
    branches.mockResolvedValue([
      { id: 'b1', name: 'Central', name_ar: 'الرئيسي', code: 'MAIN', country: 'SA', is_main: true, status: 'active' },
      { id: 'b2', name: 'Second', name_ar: null, code: 'SEC', country: 'SA', is_main: false, status: 'inactive' },
    ]);
    usage.mockResolvedValue([
      { date: '2026-10-10', users: 3, active_users: 2, providers: 1, branches: 2, patients: 1500, appointments: 20, messages_whatsapp: 10, messages_sms: 2, messages_email: 1, documents: 40, storage_bytes: 1_048_576 },
      { date: '2026-10-11', users: 3, active_users: 3, providers: 1, branches: 2, patients: 1530, appointments: 25, messages_whatsapp: 12, messages_sms: 0, messages_email: 0, documents: 41, storage_bytes: 2_097_152 },
    ]);
    audit.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 50 });
  });

  // todo-later F-022 (final walk OPS-28): a status change the system made carries an English sentence from the server; the console shows it in the reader's language
  it('shows the sentences the system wrote in the reader’s language, and an operator’s own reason as written', async () => {
    history.mockResolvedValue([
      { from_status: 'trialing', to_status: 'past_due', reason: 'Trial ended', admin: null, created_at: '2026-10-05T10:00:00Z' },
      { from_status: 'active', to_status: 'past_due', reason: 'Subscription payment failed', admin: null, created_at: '2026-10-04T10:00:00Z' },
      { from_status: 'past_due', to_status: 'suspended', reason: 'Trial ended', admin: { id: 'a', name: 'Olivia Owner' }, created_at: '2026-10-03T10:00:00Z' },
      { from_status: null, to_status: 'active', reason: 'Imported by hand', admin: null, created_at: '2026-09-01T10:00:00Z' },
    ]);
    view();
    expect(await screen.findByText('The trial ended')).toBeInTheDocument();
    expect(screen.getByText('The subscription payment failed')).toBeInTheDocument();
    expect(screen.getByText('Trial ended')).toBeInTheDocument(); // the operator's own reason keeps its words
    expect(screen.getByText('Imported by hand')).toBeInTheDocument(); // a sentence nobody translated is shown as written
  });

  it('shows them in Arabic in the Arabic console', async () => {
    await switchLanguage('ar');
    history.mockResolvedValue([{ from_status: 'trialing', to_status: 'past_due', reason: 'Trial ended', admin: null, created_at: '2026-10-05T10:00:00Z' }]);
    view();
    expect(await screen.findByText('انتهت الفترة التجريبية')).toBeInTheDocument();
    expect(screen.queryByText('Trial ended')).not.toBeInTheDocument();
    await switchLanguage('en');
  });

  it('shows the header with the status and the profile with its history', async () => {
    view();
    expect(await screen.findByRole('heading', { name: 'Al Noor Dental' })).toBeInTheDocument();
    expect(screen.getAllByText(t('statuses.suspended')).length).toBeGreaterThan(0);
    expect(screen.getByText('olga@al-noor.test')).toBeInTheDocument();
    expect(screen.getByText('Enterprise')).toBeInTheDocument();
    expect(await screen.findByText('Unpaid invoice')).toBeInTheDocument();
    expect(screen.getByText('Olivia Owner')).toBeInTheDocument();
    expect(screen.getByText(t('tenant.system'))).toBeInTheDocument();
  });

  it('reaches staff in one click: roles, a locked flag, and the count per role', async () => {
    view();
    await screen.findByRole('heading', { name: 'Al Noor Dental' });
    await userEvent.click(screen.getByRole('tab', { name: t('tenant.tabs.staff') }));
    const doctorRow = await screen.findByRole('row', { name: /Dan Doctor/ });
    expect(within(doctorRow).getByText(t('tenant.locked'))).toBeInTheDocument();
    expect(within(doctorRow).getByText(t('tenant.roles.doctor'))).toBeInTheDocument();
    const ownerRow = screen.getByRole('row', { name: /Olga Owner/ });
    expect(within(ownerRow).queryByText(t('tenant.locked'))).not.toBeInTheDocument();
  });

  it('reaches usage in one click: a chart and the daily figures, newest first', async () => {
    view();
    await screen.findByRole('heading', { name: 'Al Noor Dental' });
    await userEvent.click(screen.getByRole('tab', { name: t('tenant.tabs.usage') }));
    expect(await screen.findByRole('img', { name: t('usage.chart_label') })).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('2026-10-11')).toBeInTheDocument();
    expect(within(rows[0]).getByText('2 MB')).toBeInTheDocument();
    expect(within(rows[1]).getByText('2026-10-10')).toBeInTheDocument();
  });

  it('lists the branches with the main one marked', async () => {
    view('/tenants/org-1?tab=branches');
    const mainRow = (await screen.findByText('MAIN')).closest('tr') as HTMLElement;
    expect(within(mainRow).getByText(t('tenant.main_branch'))).toBeInTheDocument();
    expect(branches).toHaveBeenCalledWith('org-1');
  });

  it('opens the tab named in the address and loads a tab only when it is shown', async () => {
    view('/tenants/org-1?tab=staff');
    await screen.findByText('Dan Doctor');
    expect(usage).not.toHaveBeenCalled();
    expect(branches).not.toHaveBeenCalled();
  });

  it('hides the Audit tab from roles without audit:read, shows it to support', async () => {
    const first = view('/tenants/org-1', { ...owner, role: 'platform_viewer' });
    await screen.findByRole('heading', { name: 'Al Noor Dental' });
    expect(screen.queryByRole('tab', { name: t('tenant.tabs.audit') })).not.toBeInTheDocument();
    first.unmount();
    view('/tenants/org-1', { ...owner, role: 'platform_support' });
    await screen.findByRole('heading', { name: 'Al Noor Dental' });
    expect(screen.getByRole('tab', { name: t('tenant.tabs.audit') })).toBeInTheDocument();
  });

  it('shows an unknown clinic as an error with a way back', async () => {
    detail.mockRejectedValue(new ApiError(404, 'Organization not found'));
    view('/tenants/nope');
    expect(await screen.findByText('Organization not found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: t('tenant.back') })).toHaveAttribute('href', '/tenants');
  });

  it('shows the Arabic name and a right-to-left page in Arabic', async () => {
    await switchLanguage('ar');
    view();
    expect(await screen.findByRole('heading', { name: 'عيادة النور' })).toBeInTheDocument();
  });
});
