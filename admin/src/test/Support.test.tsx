import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { switchLanguage, t } from './setup';
import SupportTab from '../components/tenant/SupportTab';
import SupportSessions from '../pages/SupportSessions';
import * as supportApi from '../api/support';
import * as tenantsApi from '../api/tenants';
import type { SupportSession } from '../api/support';
import type { TenantDetail } from '../api/tenants';
import type { PlatformAdmin } from '../api/auth';
import { NAV_ITEMS } from '../layout/navigation';
import { roleCan } from '../permissions';

vi.mock('../api/support');
vi.mock('../api/tenants');

const support: PlatformAdmin = { id: 'a-2', name: 'Sam Support', email: 'sam@platform.test', role: 'platform_support', status: 'active' };
const viewer: PlatformAdmin = { id: 'a-3', name: 'Vic Viewer', email: 'vic@platform.test', role: 'platform_viewer', status: 'active' };

const tenant = (over: Partial<TenantDetail> = {}): TenantDetail => ({
  id: 'org-1', name: 'Al Noor Dental', name_ar: 'عيادة النور', slug: 'al-noor', type: 'dental_clinic', country: 'SA', status: 'active', branches: 1, active_users: 2, patients: 3,
  messages_month: 0, storage_bytes: 0, created_at: '2026-09-01T00:00:00Z', last_activity_at: null, email: null, phone: null, currency: 'SAR', timezone: 'Asia/Riyadh',
  locale: 'ar', plan: null, plan_history: [], status_changed_at: null, owners: [], support_access: 'allowed_with_notice', ...over,
});

const session = (over: Partial<SupportSession> = {}): SupportSession => ({
  id: 's1',
  organization: { id: 'org-1', name: 'Al Noor Dental', name_ar: 'عيادة النور' },
  operator: { id: 'a-2', name: 'Sam Support' },
  target_user: { id: 'u-2', name: 'Rana Reception' },
  mode: 'read_only',
  ticket_reference: 'T-100',
  reason: 'Calendar does not load',
  minutes: 30,
  status: 'active',
  requested_at: '2026-10-14T09:00:00Z',
  started_at: '2026-10-14T09:00:00Z',
  expires_at: '2026-10-14T09:30:00Z',
  ended_at: null,
  ended_by: null,
  ...over,
});

const STAFF = {
  by_role: {},
  items: [
    { id: 'u-1', name: 'Olga Owner', email: 'o@c.test', roles: ['owner'], status: 'active', last_login_at: null, locked: false },
    { id: 'u-2', name: 'Rana Reception', email: 'r@c.test', roles: ['receptionist'], status: 'active', last_login_at: null, locked: false },
    { id: 'u-3', name: 'Gone Person', email: 'g@c.test', roles: ['receptionist'], status: 'inactive', last_login_at: null, locked: false },
  ],
};

/** 028 T082 (contracts/ui.md, MVP v1.23 section 25 P45-P47): starting, opening and ending support sessions from the console. */
describe('<SupportTab>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(supportApi.list).mockResolvedValue([session()]);
    vi.mocked(tenantsApi.staff).mockResolvedValue(STAFF);
  });
  afterEach(() => vi.restoreAllMocks());

  it('shows the clinic\'s setting and its sessions', async () => {
    renderPage(<SupportTab tenant={tenant()} />, { admin: support });
    expect(await screen.findByText('Rana Reception')).toBeInTheDocument();
    expect(screen.getByText(/Allowed, with notice/)).toBeInTheDocument();
    expect(screen.getByText('T-100')).toBeInTheDocument();
    expect(supportApi.list).toHaveBeenCalledWith({ organization: 'org-1' });
  });

  it('cannot start a session while the clinic has support access off', async () => {
    renderPage(<SupportTab tenant={tenant({ support_access: 'off' })} />, { admin: support });
    await screen.findByText('Rana Reception');
    expect(screen.getByRole('button', { name: t('support.start') })).toBeDisabled();
  });

  it('has no Start session for a role without support:read_only', async () => {
    renderPage(<SupportTab tenant={tenant()} />, { admin: viewer });
    await screen.findByText('Rana Reception');
    expect(screen.queryByRole('button', { name: t('support.start') })).not.toBeInTheDocument();
  });

  it('starts a read-only session: staff member, ticket, reason and minutes', async () => {
    vi.mocked(supportApi.start).mockResolvedValue(session({ id: 's2' }));
    renderPage(<SupportTab tenant={tenant()} />, { admin: support });
    await screen.findByText('Rana Reception');
    await userEvent.click(screen.getByRole('button', { name: t('support.start') }));
    const dialog = await screen.findByRole('dialog');
    // Inactive staff are not offered; owners are (read-only may act as anyone active).
    await waitFor(() => expect(within(dialog).getByRole('option', { name: /Olga Owner/ })).toBeInTheDocument());
    expect(within(dialog).queryByRole('option', { name: /Gone Person/ })).not.toBeInTheDocument();
    await userEvent.selectOptions(within(dialog).getByLabelText(t('support.acting_as')), 'u-2');
    await userEvent.type(within(dialog).getByLabelText(t('support.ticket')), 'T-200');
    await userEvent.type(within(dialog).getByLabelText(t('reason.label')), 'The calendar shows no appointments');
    await userEvent.click(within(dialog).getByRole('button', { name: t('support.start') }));
    await waitFor(() =>
      expect(supportApi.start).toHaveBeenCalledWith('org-1', {
        user_id: 'u-2', mode: 'read_only', ticket_reference: 'T-200', reason: 'The calendar shows no appointments', minutes: 30,
      })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it.each([
    ['no staff member', '', 'T-1', 'A long enough reason', t('support.user_required')],
    ['no ticket', 'u-2', '', 'A long enough reason', t('support.ticket_required')],
    ['a short reason', 'u-2', 'T-1', 'short', t('support.reason_short')],
  ])('refuses %s before calling the API', async (_label, user, ticket, reason, message) => {
    renderPage(<SupportTab tenant={tenant()} />, { admin: support });
    await screen.findByText('Rana Reception');
    await userEvent.click(screen.getByRole('button', { name: t('support.start') }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByRole('option', { name: /Rana Reception/ })).toBeInTheDocument());
    if (user) await userEvent.selectOptions(within(dialog).getByLabelText(t('support.acting_as')), user);
    if (ticket) await userEvent.type(within(dialog).getByLabelText(t('support.ticket')), ticket);
    await userEvent.type(within(dialog).getByLabelText(t('reason.label')), reason);
    await userEvent.click(within(dialog).getByRole('button', { name: t('support.start') }));
    expect(await within(dialog).findByText(message)).toBeInTheDocument();
    expect(supportApi.start).not.toHaveBeenCalled();
  });

  it('offers a full session to platform owners only, and never as an Owner of the clinic', async () => {
    const { unmount } = renderPage(<SupportTab tenant={tenant()} />, { admin: support });
    await screen.findByText('Rana Reception');
    await userEvent.click(screen.getByRole('button', { name: t('support.start') }));
    expect(within(await screen.findByRole('dialog')).queryByRole('option', { name: /Full access/ })).not.toBeInTheDocument();
    unmount();

    renderPage(<SupportTab tenant={tenant()} />, { admin: owner });
    await screen.findByText('Rana Reception');
    await userEvent.click(screen.getByRole('button', { name: t('support.start') }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByLabelText(t('support.mode')), 'full');
    expect(within(dialog).getByText(t('support.full_note'))).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('option', { name: /Rana Reception/ })).toBeInTheDocument());
    expect(within(dialog).queryByRole('option', { name: /Olga Owner/ })).not.toBeInTheDocument();
  });

  it('opens an active session of its own operator in a new tab and ends it', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    vi.mocked(supportApi.open).mockResolvedValue({ url: 'https://app.test/support-session#code=abc' });
    vi.mocked(supportApi.end).mockResolvedValue(session({ status: 'ended' }));
    renderPage(<SupportTab tenant={tenant()} />, { admin: support });
    await userEvent.click(await screen.findByRole('button', { name: t('support.open') }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://app.test/support-session#code=abc', '_blank', 'noopener'));
    await userEvent.click(screen.getByRole('button', { name: t('support.end') }));
    expect(supportApi.end).toHaveBeenCalledWith('s1');
  });

  it('shows a pending request as waiting for an Owner, with no Open button', async () => {
    vi.mocked(supportApi.list).mockResolvedValue([session({ status: 'pending', started_at: null, expires_at: null })]);
    renderPage(<SupportTab tenant={tenant()} />, { admin: support });
    expect(await screen.findByText(t('support.waiting_owner'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('support.open') })).not.toBeInTheDocument();
  });

  it('counts down a pending request towards its 30-minute expiry', async () => {
    const requested_at = new Date(Date.now() - 10 * 60_000).toISOString();
    vi.mocked(supportApi.list).mockResolvedValue([session({ status: 'pending', requested_at, started_at: null, expires_at: null })]);
    renderPage(<SupportTab tenant={tenant()} />, { admin: support });
    expect(await screen.findByText(t('support.waiting_countdown', { minutes: 20 }))).toBeInTheDocument();
  });

  it('lists staff for a full session least-privileged first', async () => {
    renderPage(<SupportTab tenant={tenant()} />, { admin: owner });
    await screen.findByText('Rana Reception');
    await userEvent.click(screen.getByRole('button', { name: t('support.start') }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByLabelText(t('support.mode')), 'full');
    const names = within(dialog).getAllByRole('option').map((o) => o.textContent ?? '').filter((x) => /\(/.test(x));
    const rank = (label: string) => ['receptionist', 'assistant', 'doctor', 'accountant', 'admin'].findIndex((slug) => label.includes(slug));
    const ranks = names.map(rank);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it('lets only the operator, or a platform owner, end a session', async () => {
    vi.mocked(supportApi.list).mockResolvedValue([session({ operator: { id: 'a-9', name: 'Other Operator' } })]);
    const { unmount } = renderPage(<SupportTab tenant={tenant()} />, { admin: support });
    await screen.findByText('Other Operator');
    expect(screen.queryByRole('button', { name: t('support.end') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('support.open') })).not.toBeInTheDocument();
    unmount();
    renderPage(<SupportTab tenant={tenant()} />, { admin: owner });
    await screen.findByText('Other Operator');
    expect(screen.getByRole('button', { name: t('support.end') })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('support.open') })).not.toBeInTheDocument();
  });

  it('is available in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<SupportTab tenant={tenant()} />, { admin: support });
    expect(await screen.findByText('بدء جلسة')).toBeInTheDocument();
  });
});

describe('<SupportSessions>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(supportApi.list).mockResolvedValue([session(), session({ id: 's2', status: 'ended' })]);
  });

  it('lists every clinic\'s sessions with a link to the clinic\'s Support access tab', async () => {
    renderPage(<SupportSessions />, { admin: support });
    const links = await screen.findAllByRole('link', { name: 'Al Noor Dental' });
    expect(links[0]).toHaveAttribute('href', '/tenants/org-1?tab=support');
    expect(supportApi.list).toHaveBeenCalledWith({ status: undefined });
  });

  it('filters by status', async () => {
    renderPage(<SupportSessions />, { admin: support });
    await screen.findAllByText('Rana Reception');
    await userEvent.selectOptions(screen.getByLabelText(t('support.status'), { selector: 'select' }), 'active');
    await waitFor(() => expect(supportApi.list).toHaveBeenLastCalledWith({ status: 'active' }));
  });

  it('is in the menu for support and owners, not for viewers or finance', () => {
    const item = NAV_ITEMS.find((i) => i.to === '/support-sessions');
    expect(item?.permission).toBe('support:read_only');
    expect(roleCan('platform_support', 'support:read_only')).toBe(true);
    expect(roleCan('platform_owner', 'support:full')).toBe(true);
    expect(roleCan('platform_support', 'support:full')).toBe(false);
    expect(roleCan('platform_viewer', 'support:read_only')).toBe(false);
    expect(roleCan('platform_finance', 'support:read_only')).toBe(false);
  });
});
