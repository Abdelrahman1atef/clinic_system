import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, Route, RouterProvider, Routes } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../components/ui';
import AppShell from '../../layout/AppShell';
import * as usersApi from '../../api/users';
import * as organizationsApi from '../../api/organizations';
import { alertsApi } from '../../api/alerts';
import { notificationsApi } from '../../api/notifications';
import { flushPreferences, getPreference } from '../../preferences/store';
import { adminUser, makeApiError } from '../mocks/api';
import * as authApi from '../../api/auth';
import * as devClockApi from '../../api/dev-clock';

vi.mock('../../api/alerts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/alerts')>();
  const fns = { list: vi.fn() };
  return { ...actual, ...fns, alertsApi: fns };
});
vi.mock('../../api/auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/auth')>()), memberships: vi.fn(async () => []), tenantStatus: vi.fn(async () => ({ status: 'active' })) }));
vi.mock('../../api/dev-clock', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/dev-clock')>()), getClock: vi.fn() }));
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
// 049: the shell's *Finish setup* bar reads the setup list — a ready clinic here (no bar).
vi.mock('../../api/onboarding', () => ({ onboarding: vi.fn(() => Promise.resolve({ ready: true, hidden: false, signup_at: null, first_appointment_at: null, minutes_to_first_appointment: null, items: [] })), hideOnboarding: vi.fn() }));

const renderShell = (user: object = adminUser, route = '/dashboard') => {
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: (
          <Routes>
            <Route path="/" element={<AppShell />}>
              <Route path="dashboard" element={<p>dash</p>} />
              <Route path="patients" element={<p>patients page</p>} />
            </Route>
          </Routes>
        ),
      },
    ],
    { initialEntries: [route] }
  );
  return render(
    <ToastProvider>
      <AuthProvider bootstrap={{ user: user as never, support: null }}>
        <RouterProvider router={router} />
      </AuthProvider>
    </ToastProvider>
  );
};

const narrowScreen = () =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));

/** 021 US17 (FR-109; research R31; contracts/ui.md §11): the side menu collapses to a rail and is a drawer on narrow screens. */
describe('<Sidebar> — rail and drawer (021 US17)', () => {
  beforeEach(() => {
    vi.mocked(authApi.memberships).mockReset().mockResolvedValue([]);
    vi.mocked(devClockApi.getClock).mockReset().mockRejectedValue(new Error('Development clock is not enabled in this fixture'));
    vi.mocked(alertsApi.list).mockReset().mockResolvedValue({ count: 0, items: [] });
    vi.mocked(notificationsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 10, unread_count: 0, next_cursor: null });
    vi.mocked(organizationsApi.fetchLogo).mockReset().mockRejectedValue(makeApiError(404, 'No logo'));
    vi.mocked(usersApi.updateMyPreferences).mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('collapses to a rail of icons from the main-menu button and saves the choice on the account', async () => {
    renderShell({ ...adminUser, preferences: {} });
    const sidebar = screen.getByRole('complementary');
    const menu = screen.getByRole('button', { name: 'Main menu' });
    expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    expect(sidebar.className).toContain('w-sidebar');
    expect(menu).toHaveAttribute('aria-expanded', 'true');

    await userEvent.click(menu);
    expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    expect(sidebar.className).toContain('w-sidebar-rail');
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    // Icons only: each link keeps its name for screen readers and shows it as a tooltip.
    const patients = within(sidebar).getByRole('link', { name: 'Patients' });
    expect(patients).toHaveAttribute('title', 'Patients');
    expect(getPreference('sidebar_collapsed')).toBe(true);
    await flushPreferences();
    await waitFor(() => expect(usersApi.updateMyPreferences).toHaveBeenLastCalledWith({ sidebar_collapsed: true }));

    await userEvent.click(menu);
    expect(sidebar).toHaveAttribute('data-collapsed', 'false');
  });

  it('starts collapsed after a reload or on another device (the account preference)', () => {
    renderShell({ ...adminUser, preferences: { sidebar_collapsed: true } });
    expect(screen.getByRole('complementary')).toHaveAttribute('data-collapsed', 'true');
    cleanup();
    renderShell({ ...adminUser, preferences: { sidebar_collapsed: false } });
    expect(screen.getByRole('complementary')).toHaveAttribute('data-collapsed', 'false');
  });

  it('opens the menu as a drawer on a narrow screen and closes it after navigating', async () => {
    narrowScreen();
    renderShell({ ...adminUser, preferences: { sidebar_collapsed: true } });
    expect(screen.queryByRole('complementary')).toBeNull();
    const menu = screen.getByRole('button', { name: 'Main menu' });
    expect(menu).toHaveAttribute('aria-expanded', 'false');

    await userEvent.click(menu);
    const drawer = await screen.findByRole('dialog', { name: 'Main menu' });
    expect(drawer).toHaveAttribute('data-variant', 'sheet');
    expect(drawer).toHaveAttribute('data-side', 'start');
    expect(within(drawer).queryByText('Administration')).not.toBeInTheDocument();
    expect(within(drawer).queryByRole('link', { name: 'Users' })).not.toBeInTheDocument();
    // The drawer always shows the labels, whatever the rail preference.
    expect(within(drawer).getByRole('button', { name: 'Organization Settings' })).toBeInTheDocument();
    await userEvent.click(within(drawer).getByRole('link', { name: 'Patients' }));
    expect(await screen.findByText('patients page')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Main menu' })).toBeNull());
    expect(getPreference('sidebar_collapsed')).toBe(true);
  });

/** #408: the menu says what each group of links is for, instead of leaving every entry to be recognised by name. */
describe('<Sidebar> — the sections carry their own labels (#408)', () => {
  beforeEach(() => {
    vi.mocked(authApi.memberships).mockReset().mockResolvedValue([]);
    vi.mocked(devClockApi.getClock).mockReset().mockRejectedValue(new Error('Development clock is not enabled in this fixture'));
    vi.mocked(alertsApi.list).mockReset().mockResolvedValue({ count: 0, items: [] });
    vi.mocked(notificationsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 10, unread_count: 0, next_cursor: null });
    vi.mocked(organizationsApi.fetchLogo).mockReset().mockRejectedValue(makeApiError(404, 'No logo'));
    vi.mocked(usersApi.updateMyPreferences).mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** The owner fixture plus the money and report grants, so the menu has more than one section to label. */
  const withMoney = {
    ...adminUser,
    permissions: [...adminUser.permissions, 'invoices:read', 'reports:read'],
    scopes: { ...(adminUser.scopes ?? {}), 'invoices:read': 'all', 'reports:read': 'all' },
  };

  it('labels each group of the working day with its section', async () => {
    renderShell(withMoney);
    const sidebar = screen.getByRole('complementary');
    expect(await within(sidebar).findByTestId('nav-section-nav.main')).toHaveTextContent('Main');
    expect(within(sidebar).getByTestId('nav-section-nav.billing')).toHaveTextContent('Billing');
    // The label sits above the items of its own section, not over the whole list.
    const main = within(sidebar).getByTestId('nav-section-nav.main');
    expect(within(main).getByRole('link', { name: 'Patients' })).toBeInTheDocument();
    expect(within(main).queryByRole('link', { name: 'Invoices' })).toBeNull();
    expect(within(within(sidebar).getByTestId('nav-section-nav.billing')).getByRole('link', { name: 'Invoices' })).toBeInTheDocument();
  });

  it('labels the groups inside *Everything else* too, once it is open', async () => {
    renderShell(withMoney);
    const sidebar = screen.getByRole('complementary');
    await userEvent.click(within(sidebar).getByTestId('nav-more'));
    // Reports is a Main-section entry, so below the line it keeps the Main label rather than joining the daily list.
    const reports = within(sidebar).getByRole('link', { name: 'Reports' });
    const group = reports.closest('[data-testid^="nav-section-"]') as HTMLElement;
    expect(group).not.toBeNull();
    expect(group).toHaveAttribute('data-testid', 'nav-section-nav.main');
    expect(group).toHaveTextContent('Main');
    // The heading is the first thing in the group, above the entry it labels.
    expect(group.firstElementChild).toHaveTextContent('Main');
  });

  it('keeps the labels for screen readers when the menu is a rail', async () => {
    renderShell({ ...adminUser, preferences: { sidebar_collapsed: true } });
    const sidebar = screen.getByRole('complementary');
    const main = await within(sidebar).findByTestId('nav-section-nav.main');
    expect(main).toHaveTextContent('Main');
    expect((main.firstElementChild as HTMLElement).className.split(/\s+/)).toContain('sr-only');
  });
});


  it('no longer holds the user block or the sign-out buttons (they live in the user menu)', () => {
    renderShell();
    const sidebar = screen.getByRole('complementary');
    expect(within(sidebar).queryByText('Admin User')).toBeNull();
    expect(within(sidebar).queryByRole('button', { name: 'Logout' })).toBeNull();
    expect(within(sidebar).queryByRole('button', { name: 'Sign out of all devices' })).toBeNull();
  });
});
