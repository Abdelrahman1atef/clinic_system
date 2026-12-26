import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../components/ui';
import AppShell from '../../layout/AppShell';
import { adminUser, doctorUser, receptionistUser, makeApiError } from '../mocks/api';
import { switchLanguage } from '../setup';
import * as authApi from '../../api/auth';
import * as organizationsApi from '../../api/organizations';
import { alertsApi } from '../../api/alerts';
import { notificationsApi } from '../../api/notifications';
import * as devClockApi from '../../api/dev-clock';

vi.mock('../../api/auth');
vi.mock('../../api/dev-clock', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/dev-clock')>()), getClock: vi.fn() }));
vi.mock('../../api/alerts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/alerts')>();
  const fns = { list: vi.fn() };
  return { ...actual, ...fns, alertsApi: fns };
});
// 023 US7: the bell also reads the stored notifications.
vi.mock('../../api/notifications', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/notifications')>();
  const fns = { list: vi.fn(), markRead: vi.fn(), markAllRead: vi.fn() };
  return { ...actual, ...fns, notificationsApi: fns };
});
vi.mock('../../api/organizations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/organizations')>();
  return { ...actual, fetchLogo: vi.fn() };
});
// 049: the shell's *Finish setup* bar reads the setup list — a ready clinic here (no bar); SetupBanner.test covers the bar.
vi.mock('../../api/onboarding', () => ({ onboarding: vi.fn(() => Promise.resolve({ ready: true, hidden: false, signup_at: null, first_appointment_at: null, minutes_to_first_appointment: null, items: [] })), hideOnboarding: vi.fn() }));

/** 021 US17: the user block moved from the sidebar to the top bar's user menu. */
const openUserMenu = async (name = 'Admin User') => {
  fireEvent.click(screen.getByRole('button', { name: `Account: ${name}` }));
  return screen.findByRole('dialog', { name: `Account: ${name}` });
};

const renderShell = async (route = '/patients', user = adminUser) => {
  vi.mocked(authApi.refresh).mockResolvedValue({ user, support: null });
  const result = render(
    <AuthProvider>
      <ToastProvider>
        <MemoryRouter initialEntries={[route]}>
          <Routes>
            <Route path="/" element={<AppShell />}>
              <Route path="dashboard" element={<p>dash</p>} />
              <Route path="clinic-settings" element={<p>clinic settings page</p>} />
              <Route path="patients" element={<p>patients page</p>} />
              <Route path="admin/users" element={<p>users page</p>} />
              <Route path="admin/org" element={<p>org page</p>} />
            </Route>
            <Route path="/login" element={<p>login page</p>} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </AuthProvider>
  );
  // 026 (R5): AuthProvider's bootstrap refresh resolves on a microtask — flush it before the caller asserts.
  await act(async () => {});
  return result;
};

describe('<AppShell>', () => {
  beforeEach(() => {
    vi.mocked(devClockApi.getClock).mockReset().mockRejectedValue(new Error('Development clock is not enabled in this fixture'));
    vi.mocked(alertsApi.list).mockReset().mockResolvedValue({ count: 0, items: [] });
    vi.mocked(notificationsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 10, unread_count: 0, next_cursor: null });
    vi.mocked(organizationsApi.fetchLogo).mockReset().mockRejectedValue(makeApiError(404, 'No logo'));
  });

  it('groups the Owner’s administration links under Clinic settings and highlights the current route', async () => {
    await renderShell('/patients');
    // #138: the two tiers replaced the section headings. The working day is the list itself, and everything needed monthly or at setup
    // sits behind one control - which is where an owner's administration links live now, since they also reach them from Clinic settings.
    expect(screen.getByTestId('nav-more')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Users' })).not.toBeInTheDocument();
    const active = screen.getByRole('link', { name: /Patients/ });
    expect(active).toHaveAttribute('aria-current', 'page');
    expect(active.className).toContain('inset-bar-start');
    expect(screen.getByRole('link', { name: /Dashboard/ })).not.toHaveAttribute('aria-current');
    expect(screen.getByText('patients page')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Organization Settings' }));
    expect(await screen.findByText('clinic settings page')).toBeInTheDocument();
  });

  it('keeps the Administration links in the sidebar for an Admin with access, behind the one control', async () => {
    await renderShell('/patients', { ...adminUser, roles: ['admin'] });
    // #138: not in the working-day list, but one click away - an admin does not lose a destination, it moves to the second tier.
    fireEvent.click(screen.getByTestId('nav-more'));
    expect(screen.getByRole('link', { name: 'Users' })).toBeInTheDocument();
  });

  it('describes the second tier by what it is for, naming no page the viewer may not have (#138)', async () => {
    // The earlier gloss named "the books, the reports and the settings" to whoever opened the control, and the front desk's second
    // tier holds none of them. The line is now about the list's purpose, and it only appears when there is a list to summarise.
    const financeOwner = {
      ...adminUser,
      permissions: [...adminUser.permissions, 'reports:read', 'invoices:read', 'payments:read', 'income:read', 'accounting:read', 'cash_counts:read'],
    };
    financeOwner.scopes = Object.fromEntries(financeOwner.permissions.map((pair) => [pair, 'all']));
    await renderShell('/patients', financeOwner);
    expect(screen.getByTestId('nav-more')).toBeInTheDocument();
    expect(screen.getByText('what is needed monthly or at setup')).toBeInTheDocument();
  });

  it('drops that line when the second tier is one entry, as it is for the front desk (#138)', async () => {
    const frontDesk = {
      ...receptionistUser,
      permissions: [...receptionistUser.permissions, 'invoices:read', 'invoices:create', 'payments:read'],
    };
    frontDesk.scopes = Object.fromEntries(frontDesk.permissions.map((pair) => [pair, 'all']));
    await renderShell('/patients', frontDesk);
    expect(screen.getByTestId('nav-more')).toBeInTheDocument();
    expect(screen.queryByText('what is needed monthly or at setup')).not.toBeInTheDocument();
  });

  it('shows the signed-in user and role in the user menu and offers logout (revoking the session on the API)', async () => {
    vi.mocked(authApi.logout).mockResolvedValue();
    await renderShell('/dashboard');
    const menu = await openUserMenu();
    expect(within(menu).getByText('Admin User')).toBeInTheDocument();
    expect(within(menu).getByText('Owner')).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('button', { name: 'Logout' }));
    expect(await screen.findByText('login page')).toBeInTheDocument();
    expect(authApi.logout).toHaveBeenCalledWith(false);
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('refresh_token')).toBeNull();
  });

  it('signs out of every device after confirming (013 B005-1)', async () => {
    vi.mocked(authApi.logout).mockResolvedValue();
    await renderShell('/dashboard');
    fireEvent.click(within(await openUserMenu()).getByRole('button', { name: 'Sign out of all devices' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sign out of all devices' });
    expect(dialog).toHaveTextContent('including this one');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out of all devices' }));
    expect(await screen.findByText('login page')).toBeInTheDocument();
    expect(authApi.logout).toHaveBeenCalledWith(true);
    expect(localStorage.getItem('refresh_token')).toBeNull();
  });

  it('labels the user by role and lists several roles', async () => {
    await renderShell('/dashboard', { ...adminUser, roles: ['doctor', 'admin'] });
    expect(within(await openUserMenu()).getByText('Doctor, Admin')).toBeInTheDocument();
  });

  it('falls back to provider/staff when the user has no roles yet', async () => {
    await renderShell('/dashboard', { ...adminUser, roles: [], is_provider: true });
    expect(within(await openUserMenu()).getByText('Provider')).toBeInTheDocument();
  });

  it('hides navigation the user has no permission for (spec §20)', async () => {
    await renderShell('/dashboard', doctorUser);
    expect(screen.queryByText('Administration')).toBeNull();
    expect(screen.queryByRole('link', { name: /Users/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Roles/ })).toBeNull();
    expect(screen.getByRole('link', { name: /Patients/ })).toBeInTheDocument();
    expect(within(await openUserMenu('Dina Doctor')).getByText('Doctor')).toBeInTheDocument();
  });

  it('shows the treatment plans sidebar entry only with treatment_plans:read (T049)', async () => {
    await renderShell('/dashboard', doctorUser);
    expect(screen.queryByRole('link', { name: /Treatment plans/ })).toBeNull();
    cleanup();

    const withGrant = { ...doctorUser, permissions: [...doctorUser.permissions, 'treatment_plans:read'] };
    await renderShell('/dashboard', withGrant);
    expect(screen.getByRole('link', { name: /Treatment plans/ })).toBeInTheDocument();
  });

  it('uses the layout tokens for sidebar width and header height', async () => {
    await renderShell();
    expect(screen.getByRole('complementary').className).toContain('w-sidebar');
    expect(screen.getByRole('banner').className).toContain('h-header');
  });

  it('flips direction and relabels when the language toggle is used', async () => {
    await renderShell('/dashboard');
    expect(document.documentElement.dir).toBe('ltr');
    fireEvent.click(screen.getByRole('button', { name: 'Language' }));
    await screen.findByRole('link', { name: /لوحة القيادة/ });
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.getByRole('link', { name: /لوحة القيادة/ })).toHaveAttribute('aria-current', 'page');
    await switchLanguage('en');
  });
});
