import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, Route, RouterProvider, Routes, useLocation } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../components/ui';
import AppShell from '../../layout/AppShell';
import { invalidateOrgLogo } from '../../layout/logoStore';
import * as authApi from '../../api/auth';
import * as appointmentsApi from '../../api/appointments';
import * as organizationsApi from '../../api/organizations';
import { alertsApi, type AlertItem } from '../../api/alerts';
import { notificationsApi } from '../../api/notifications';
import { adminUser, doctorUser, makeApiError } from '../mocks/api';
import { switchLanguage } from '../setup';
import { localToday } from '../../utils/date';

vi.mock('../../api/auth');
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
  return { ...actual, fetchLogo: vi.fn(), uploadLogo: vi.fn() };
});
vi.mock('../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/appointments')>();
  return { ...actual, today: vi.fn() };
});
vi.mock('../../api/dev-clock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/dev-clock')>()),
  getClock: vi.fn(async () => { throw new Error('Development clock is not enabled in this fixture'); }),
}));
// 049: the shell's *Finish setup* bar reads the setup list — a ready clinic here (no bar).
vi.mock('../../api/onboarding', () => ({ onboarding: vi.fn(() => Promise.resolve({ ready: true, hidden: false, signup_at: null, first_appointment_at: null, minutes_to_first_appointment: null, items: [] })), hideOnboarding: vi.fn() }));

const organization = { id: 'org1', name: 'Smile Clinic', name_ar: 'عيادة الابتسامة' };
const owner = { ...adminUser, organization };
const doctor = { ...doctorUser, organization };

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

/** The shell with a visit page inside it — the bar must work without leaving the visit. */
const renderShell = async (route = '/encounters/e1', user: object = owner) => {
  vi.mocked(authApi.refresh).mockResolvedValue({ user, support: null } as never);
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: (
          <Routes>
            <Route path="/" element={<AppShell />}>
              <Route path="encounters/:id" element={<div style={{ height: 3000 }}><p>Visit ENC-1 notes</p><Where /></div>} />
              <Route path="today" element={<><p>Today page</p><Where /></>} />
              <Route path="dashboard" element={<p>dash</p>} />
            </Route>
            <Route path="/login" element={<p>login page</p>} />
          </Routes>
        ),
      },
    ],
    { initialEntries: [route] }
  );
  const result = render(
    <ToastProvider>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </ToastProvider>
  );
  // 026 (R5): AuthProvider's bootstrap refresh resolves on a microtask — flush it before the caller asserts.
  await act(async () => {});
  return result;
};

const alert = (over: Partial<AlertItem>): AlertItem => ({ kind: 'waiting', severity: 'info', title_key: 'alerts.waiting', params: {}, link: '/today', ...over });

const sara = { name: 'Sara Ali', name_ar: 'سارة علي' };

const todayBoard = (): appointmentsApi.TodayData => ({
  date: localToday(),
  branch_id: 'br1',
  holiday: null,
  providers: [{ id: 'u2', name: 'Dina Doctor', name_ar: null }],
  cards: [
    {
      appointment: { id: 'a1', appointment_number: 'APT-1', status: 'checked_in', start_time: '09:00', end_time: '09:30', type: 'new', check_in_time: new Date().toISOString() },
      patient: { id: 'p1', ...sara, patient_number: 'P-00001', alert_flags: { allergies: false, chronic: false, medications: false, no_show: false } },
      provider: { id: 'u2', name: 'Dina Doctor', name_ar: null },
      room: null,
      encounter: null,
      has_intake: false,
    },
  ],
});

/** 021 US17 (FR-108, FR-110–FR-112; contracts/ui.md §11): the control bar. */
describe('<TopHeader> — the control bar (021 US17)', () => {
  beforeEach(() => {
    invalidateOrgLogo('org1');
    vi.mocked(organizationsApi.fetchLogo).mockReset().mockRejectedValue(makeApiError(404, 'No logo'));
    vi.mocked(alertsApi.list).mockReset().mockResolvedValue({ count: 0, items: [] });
    vi.mocked(notificationsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 10, unread_count: 0, next_cursor: null });
    vi.mocked(appointmentsApi.today).mockReset().mockResolvedValue(todayBoard());
    vi.mocked(authApi.logout).mockReset().mockResolvedValue();
    URL.createObjectURL = vi.fn(() => 'blob:logo');
    URL.revokeObjectURL = vi.fn();
  });

  it("shows the organisation's name while it has no logo (Arabic name in Arabic)", async () => {
    await renderShell();
    const bar = screen.getByRole('banner');
    expect(await within(bar).findByText('Smile Clinic')).toBeInTheDocument();
    expect(organizationsApi.fetchLogo).toHaveBeenCalledWith('org1');
    await switchLanguage('ar');
    expect(await within(bar).findByText('عيادة الابتسامة')).toBeInTheDocument();
  });

  it('shows the uploaded logo, named after the organisation', async () => {
    vi.mocked(organizationsApi.fetchLogo).mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
    await renderShell();
    const logo = await within(screen.getByRole('banner')).findByRole('img', { name: 'Smile Clinic' });
    expect(logo).toHaveAttribute('src', 'blob:logo');
  });

  it('counts the alerts on the bell and lists each with a link to its source', async () => {
    vi.mocked(alertsApi.list).mockResolvedValue({
      count: 2,
      items: [
        alert({ severity: 'warning', params: { ...sara, minutes: 25, appointment_id: 'a1' } }),
        alert({ kind: 'follow_up_due', title_key: 'alerts.follow_up_due', params: { name: 'Omar Hasan', name_ar: null, date: '2026-10-05', encounter_id: 'e9' }, link: '/encounters/e9' }),
      ],
    });
    await renderShell();
    const bell = await screen.findByRole('button', { name: 'Alerts: 2' });
    expect(within(bell).getByText('2')).toBeInTheDocument();

    await userEvent.click(bell);
    const panel = await screen.findByRole('dialog', { name: 'Alerts' });
    const waiting = within(panel).getByRole('link', { name: /Sara Ali is waiting — 25 min/ });
    expect(waiting).toHaveAttribute('href', '/today');
    expect(waiting).toHaveAttribute('data-severity', 'warning');
    expect(within(panel).getByRole('link', { name: /Follow-up due for Omar Hasan on 5 Oct 2026/ })).toHaveAttribute('href', '/encounters/e9');

    await userEvent.click(waiting);
    expect(await screen.findByText('Today page')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Alerts' })).toBeNull();
  });

  it("words the coverage alerts (021 US19) with the company in the user's language, each linking to the patient's coverage", async () => {
    const params = { name: 'Sara Ali', name_ar: 'سارة علي', company: 'Gulf Health', company_ar: 'الخليج الصحية', patient_id: 'p1' };
    vi.mocked(alertsApi.list).mockResolvedValue({
      count: 2,
      items: [
        alert({ kind: 'coverage_expired', severity: 'danger', title_key: 'alerts.coverage_expired', params: { ...params, date: '2026-10-01' }, link: '/patients/p1?coverage=1' }),
        alert({ kind: 'coverage_expiring', severity: 'warning', title_key: 'alerts.coverage_expiring', params: { ...params, date: '2026-10-20' }, link: '/patients/p1?coverage=1' }),
      ],
    });
    await renderShell();
    await userEvent.click(await screen.findByRole('button', { name: 'Alerts: 2' }));
    const panel = await screen.findByRole('dialog', { name: 'Alerts' });
    expect(within(panel).getByRole('link', { name: /Sara Ali's insurance card \(Gulf Health\) expired on 1 Oct 2026/ })).toHaveAttribute('href', '/patients/p1?coverage=1');
    expect(within(panel).getByRole('link', { name: /Sara Ali's insurance card \(Gulf Health\) expires on 20 Oct 2026/ })).toHaveAttribute('data-severity', 'warning');

    await switchLanguage('ar');
    expect(await within(panel).findAllByRole('link', { name: /سارة علي.*الخليج الصحية/ })).toHaveLength(2);
    await switchLanguage('en');
  });

  // Smoke walk 1: Arabic counts take their plural form (the waiting minutes, the alerts not shown).
  it('words the counts in Arabic with their plural forms', async () => {
    vi.mocked(alertsApi.list).mockResolvedValue({
      count: 5,
      items: [alert({ params: { ...sara, minutes: 7, appointment_id: 'a1' } }), alert({ params: { name: 'Omar Hasan', name_ar: null, minutes: 2, appointment_id: 'a2' } })],
    });
    await switchLanguage('ar');
    await renderShell();
    await userEvent.click(await screen.findByRole('button', { name: 'التنبيهات: 5' }));
    const panel = await screen.findByRole('dialog', { name: 'التنبيهات' });
    expect(within(panel).getByRole('link', { name: /سارة علي في الانتظار — 7 دقائق/ })).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: /Omar Hasan في الانتظار — دقيقتان/ })).toBeInTheDocument();
    expect(within(panel).getByText('3 تنبيهات أخرى غير معروضة')).toBeInTheDocument();
    await switchLanguage('en');
  });

  it('says so when there is nothing to show, without a count', async () => {
    await renderShell();
    const bell = await screen.findByRole('button', { name: 'Alerts: 0' });
    expect(within(bell).queryByText('0')).toBeNull();
    await userEvent.click(bell);
    expect(await screen.findByText('No alerts right now')).toBeInTheDocument();
  });

  it('opens the waiting list over the visit and returns to the same scroll place', async () => {
    await renderShell('/encounters/e1', doctor);
    const main = document.getElementById('app-main') as HTMLElement;
    main.scrollTop = 640;

    await userEvent.click(screen.getByRole('button', { name: 'Waiting room' }));
    const sheet = await screen.findByRole('dialog', { name: "Today's waiting room" });
    expect(sheet).toHaveAttribute('data-variant', 'sheet');
    expect(await within(sheet).findByRole('table')).toBeInTheDocument();
    expect(within(sheet).getByRole('radio', { name: 'Table', checked: true })).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Cards' }));
    expect(await within(sheet).findByTestId('today-board')).toHaveAttribute('data-layout', 'stacked');
    expect(await within(sheet).findByText('Sara Ali')).toBeInTheDocument();
    expect(within(sheet).getByRole('radio', { name: /^Waiting/, checked: true })).toBeInTheDocument();
    expect(within(sheet).getAllByRole('radio')).toHaveLength(5);
    expect(appointmentsApi.today).toHaveBeenCalledWith({});
    // The visit is still there under the panel.
    expect(screen.getByText('Visit ENC-1 notes')).toBeInTheDocument();

    main.scrollTop = 0; // whatever moved the page while the panel was open
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: "Today's waiting room" })).toBeNull());
    await waitFor(() => expect(main.scrollTop).toBe(640));
    expect(screen.getByTestId('where')).toHaveTextContent('/encounters/e1');
  });

  it('hides the waiting-list button from users who cannot read appointments', async () => {
    await renderShell('/dashboard', { ...owner, permissions: ['patients:read'] });
    expect(screen.queryByRole('button', { name: 'Waiting room' })).toBeNull();
  });

  it('keeps profile, sign out and sign out of all devices in the user menu', async () => {
    await renderShell('/dashboard');
    const sidebar = screen.getByRole('complementary');
    expect(within(sidebar).queryByRole('button', { name: 'Logout' })).toBeNull();
    expect(within(sidebar).queryByRole('button', { name: 'Sign out of all devices' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Account: Admin User' }));
    const menu = await screen.findByRole('dialog', { name: 'Account: Admin User' });
    expect(within(menu).getByText('Admin User')).toBeInTheDocument();
    expect(within(menu).getByText('Owner')).toBeInTheDocument();

    await userEvent.click(within(menu).getByRole('button', { name: 'My profile' }));
    const profile = await screen.findByRole('dialog', { name: 'My profile' });
    expect(within(profile).getByText('admin@clinic.com')).toBeInTheDocument();
    await userEvent.click(within(profile).getByRole('button', { name: 'Close' }));

    await userEvent.click(screen.getByRole('button', { name: 'Account: Admin User' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Account: Admin User' })).getByRole('button', { name: 'Sign out of all devices' }));
    const confirm = await screen.findByRole('dialog', { name: 'Sign out of all devices' });
    expect(confirm).toHaveTextContent('including this one');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Sign out of all devices' }));
    expect(await screen.findByText('login page')).toBeInTheDocument();
    expect(authApi.logout).toHaveBeenCalledWith(true);
  });

  it('signs out from the user menu', async () => {
    await renderShell('/dashboard');
    await userEvent.click(screen.getByRole('button', { name: 'Account: Admin User' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Account: Admin User' })).getByRole('button', { name: 'Logout' }));
    expect(await screen.findByText('login page')).toBeInTheDocument();
    expect(authApi.logout).toHaveBeenCalledWith(false);
  });

  it('carries the patient search and the language switch — no time-format (it lives in the user menu, owner 2026-10-31) and no light/dark control', async () => {
    await renderShell('/dashboard');
    const bar = screen.getByRole('banner');
    expect(within(bar).getByRole('combobox', { name: 'Find a patient' })).toBeInTheDocument();
    expect(within(bar).queryByRole('radiogroup', { name: 'Time format' })).toBeNull();
    expect(within(bar).getByRole('button', { name: 'Language' })).toBeInTheDocument();
    expect(within(bar).queryByRole('button', { name: /dark|light|theme/i })).toBeNull();
    expect(within(bar).queryByRole('switch')).toBeNull();
  });
});
