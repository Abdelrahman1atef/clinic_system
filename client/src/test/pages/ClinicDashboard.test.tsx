import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import Dashboard from '../../pages/Dashboard';
import ClinicSettingsView from '../../pages/ClinicSettingsView';
import * as appointmentsApi from '../../api/appointments';
import * as patientsApi from '../../api/patients';
import * as coverageApi from '../../api/coverage';
import { ApiError } from '../../api/client';
import { renderPage } from '../render';
import { BillAlertsProvider } from '../../components/billing/BillAlerts';
import { adminUser, doctorUser, receptionistUser } from '../mocks/api';
import { switchLanguage } from '../setup';
import { addDays, localToday } from '../../utils/date';
import * as reportsApi from '../../api/reports';
import { dashboardAnswer, overviewAnswer } from '../components/reports/fixtures';
import { accountantUser, doctorWithReports, ownerWithReports } from '../components/reports/users';
import * as billingApi from '../../api/billing';

// 031: the dashboard's onboarding card — a clinic that did not sign up on its own shows none.
vi.mock('../../api/onboarding', () => ({ onboarding: vi.fn(() => Promise.resolve({ hidden: false, signup_at: null, first_appointment_at: null, minutes_to_first_appointment: null, items: [] })), hideOnboarding: vi.fn() }));
vi.mock('../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/appointments')>();
  return { ...actual, today: vi.fn(), todayStats: vi.fn(), visitCategory: vi.fn() };
});
vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  return { ...actual, get: vi.fn(), advancedSearch: vi.fn() };
});
vi.mock('../../api/reports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/reports')>();
  // 079 WP-13 T081-01: the dashboard now composes the overview, so every suite that renders it has to answer that call - the guard that fails on an
  // unmocked request stays strict rather than being relaxed.
  return { ...actual, dashboard: vi.fn(), overview: vi.fn(async () => overviewAnswer()) };
});
vi.mock('../../api/billing', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/billing')>()), toCollect: vi.fn() }));
vi.mock('../../api/coverage');
vi.mock('../../api/insurance-companies');
vi.mock('../../api/waitlist', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/waitlist')>()), list: vi.fn(async () => []) }));

type Card = appointmentsApi.TodayCard;

const card = (id: string, over: Partial<Omit<Card, 'appointment'>> & { appointment?: Partial<Card['appointment']> } = {}): Card => {
  const { appointment, ...rest } = over;
  return {
    appointment: { id, appointment_number: `APT-${id}`, status: 'checked_in', start_time: '09:00', end_time: '09:30', type: 'new', check_in_time: new Date().toISOString(), ...appointment },
    patient: { id: `p-${id}`, name: `Patient ${id}`, name_ar: null, patient_number: `P-${id}`, alert_flags: { allergies: false, chronic: false, medications: false, no_show: false }, photo_url: null },
    provider: { id: 'u2', name: 'Dina Doctor', name_ar: 'دينا الطبيبة', photo_url: null, specialty: 'Endodontics', default_room: { id: 'r4', name: 'Chair 4' } },
    room: { id: 'r1', name: 'Chair 1' },
    encounter: null,
    has_intake: false,
    coverage: null,
    visit_category: 'new_consultation',
    follow_ups_since_consultation: 0,
    ...rest,
  };
};

const CARDS: Card[] = [
  card('a1', { patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001', alert_flags: { allergies: false, chronic: false, medications: false, no_show: false } }, appointment: { type: 'follow_up' }, visit_category: 'follow_up', follow_ups_since_consultation: 1 }),
  card('a2', { patient: { id: 'p2', name: 'Omar Hasan', name_ar: null, patient_number: 'P-00002', alert_flags: { allergies: false, chronic: false, medications: false, no_show: false } }, appointment: { start_time: '09:30' } }),
  card('a3', { patient: { id: 'p3', name: 'Huda Saleh', name_ar: null, patient_number: 'P-00003', alert_flags: { allergies: false, chronic: false, medications: false, no_show: false } }, appointment: { start_time: '10:00', type: 'emergency', status: 'scheduled', check_in_time: null } }),
];

const BOARD = (cards: Card[] = CARDS): appointmentsApi.TodayData => ({
  date: localToday(), branch_id: 'br1', holiday: null, providers: [{ id: 'u2', name: 'Dina Doctor', name_ar: 'دينا الطبيبة' }], cards,
});

const OWN_STATS: appointmentsApi.TodayStats = { booked: 6, awaiting_payment: 0, waiting: 2, in_chair: 1, done: 1, no_show: 1, new_consultations: 5, follow_ups: 1 };
const BRANCH_STATS: appointmentsApi.TodayStats = { booked: 14, awaiting_payment: 0, waiting: 3, in_chair: 2, done: 5, no_show: 1, new_consultations: 9, follow_ups: 5 };

const SARA: patientsApi.Patient = {
  id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', first_name_ar: 'سارة', last_name_ar: 'علي', phone: '+966500000001',
  gender: 'female', date_of_birth: '1990-05-04T00:00:00.000Z', national_id: '1234567890', nationality: 'JO', photo_url: null, status: 'active',
};

/** A doctor whose administrator set an employee number, a default room and a photo. */
const doctor = {
  ...doctorUser,
  avatar_url: '/users/u2/avatar?v=bbb',
  employee_number: 'EMP-104',
  specialty: 'Endodontics',
  default_room_id: 'r4',
  default_room: { id: 'r4', name: 'Chair 4' },
};

const accountant = {
  ...adminUser,
  id: 'u9',
  first_name: 'Aya',
  last_name: 'Accounts',
  roles: ['accountant'],
  is_provider: false,
  permissions: ['patients:read', 'services:read'],
  scopes: { 'patients:read': 'all', 'services:read': 'all' } as Record<string, string> | undefined,
};

const Where = () => {
  const location = useLocation();
  return <p>target {location.pathname}{location.search}</p>;
};

// 041 (MVP v1.40 §8 rule 27): these cases check the waiting room's cards; the table (the default) has its own tests.
const withCards = <U extends { preferences?: Record<string, unknown> }>(user: U): U => ({ ...user, preferences: { ...(user.preferences ?? {}), waiting_view: 'cards' } });

const renderDashboard = (user: typeof adminUser = doctor) =>
  renderPage(<BillAlertsProvider><Dashboard /></BillAlertsProvider>, {
    route: '/dashboard',
    path: '/dashboard',
    user: withCards(user),
    extraRoutes: (
      <>
        <Route path="/patients/:id" element={<Where />} />
        <Route path="/encounters/:id" element={<Where />} />
        <Route path="/billing/income" element={<Where />} />
      </>
    ),
  });

const region = (name: string | RegExp) => screen.findByRole('region', { name });
const rowOf = async (patient: string) => (await screen.findByRole('article', { name: new RegExp(patient) })) as HTMLElement;

/**
 * 021 US16 (FR-103–FR-107; MVP v1.16 §8 rules 18–19, §15 note; research R37; contracts/ui.md §11): the clinic dashboard is
 * the home page of appointment readers — *My card*, today's statistics and a patient search on top, the waiting list
 * below (its title refreshes it), rows coloured by visit category with a legend and a label; a row or a search result
 * opens the pre-visit panel. Users without appointment access keep the old dashboard.
 */
describe('<ClinicDashboard>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(appointmentsApi.today).mockReset().mockImplementation(async () => BOARD());
    vi.mocked(appointmentsApi.todayStats).mockReset().mockResolvedValue(OWN_STATS);
    vi.mocked(appointmentsApi.visitCategory).mockReset().mockResolvedValue({ category: 'follow_up', anchor: null, follow_ups_since: 1, last_follow_up_date: null, window_days: 14 });
    vi.mocked(patientsApi.get).mockReset().mockResolvedValue(SARA);
    vi.mocked(patientsApi.advancedSearch).mockReset().mockResolvedValue({ items: [SARA], total: 1, skip: 0, take: 8 });
    vi.mocked(coverageApi.get).mockReset().mockResolvedValue(null);
    URL.createObjectURL = vi.fn(() => 'blob:photo');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('puts greeting, role, date and patient actions together before the waiting room for every role', async () => {
    const doctorView = renderDashboard(doctor);
    const waiting = await screen.findByRole('button', { name: /waiting room/i });
    const greeting = screen.getByRole('heading', { level: 1, name: /Welcome back, Dina Doctor/ });
    expect(doctorView.container.querySelector('time')).toHaveAttribute('dateTime', localToday());
    const search = screen.getByRole('searchbox', { name: 'Search patients' });
    expect(greeting.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(search.compareDocumentPosition(waiting) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'My card' })).toBeNull();
    const deskView = renderDashboard(receptionistUser);
    const deskWaiting = await within(deskView.container).findByRole('button', { name: /waiting room/i });
    const deskGreeting = within(deskView.container).getByRole('heading', { level: 1, name: /Welcome back, Rana Reception/ });
    const deskSearch = within(deskView.container).getByRole('searchbox', { name: 'Search patients' });
    expect(deskGreeting.compareDocumentPosition(deskSearch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(deskSearch.compareDocumentPosition(deskWaiting) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('places Bills to collect above the waiting room and the daily glance below it', async () => {
    vi.mocked(reportsApi.dashboard).mockResolvedValue(dashboardAnswer({ date: localToday() }));
    renderDashboard({ ...accountantUser, permissions: [...accountantUser.permissions, 'appointments:read', 'reports:read'], scopes: { ...accountantUser.scopes, 'reports:read': 'financial' } });
    vi.mocked(billingApi.toCollect).mockResolvedValue({ items: [], count: 0, skip: 0, take: 5, currency: 'SAR', latest: null });
    const bills = await screen.findByText('Bills to collect (0)');
    const billsCard = bills.parentElement?.parentElement?.parentElement;
    expect(billsCard).toBeTruthy();
    const waiting = await screen.findByRole('button', { name: /waiting room/i });
    const glance = await region('Today at a glance');
    expect(billsCard!.compareDocumentPosition(waiting) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(waiting.compareDocumentPosition(glance) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('opens Clinic settings as a dedicated full-page view', async () => {
    renderDashboard(adminUser);
    expect(screen.queryByRole('button', { name: 'Clinic settings' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('onboarding-checklist')).not.toBeInTheDocument();
    const fullPage = renderPage(<ClinicSettingsView />);
    expect(await screen.findByRole('heading', { name: 'Clinic settings' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Branch settings' })).toHaveAttribute('href', '/admin/branch');
    fullPage.unmount();
  });

  describe('compact greeting row', () => {
    it('shows the role and localized name without a duplicate profile card', async () => {
      const view = renderDashboard(doctor);
      expect(screen.getByRole('heading', { level: 1, name: /Welcome back, Dina Doctor/ })).toBeInTheDocument();
      expect(view.container.querySelector('time')).toHaveAttribute('dateTime', localToday());
      expect(screen.queryByRole('region', { name: 'My card' })).toBeNull();
    });

    it('greets the user and reads in Arabic', async () => {
      await switchLanguage('ar');
      renderDashboard(doctor);
      expect(screen.getByRole('heading', { level: 1, name: /مرحباً بعودتك، Dina Doctor/ })).toBeInTheDocument();
      expect(screen.getByRole('time')).toHaveAttribute('dateTime', localToday());
      expect(screen.queryByRole('region', { name: 'بطاقتي' })).toBeNull();
    });

    // Smoke walk 1: the Arabic name first in the Arabic interface, wherever 021 names a person.
    it('greets and names the user in Arabic when they have an Arabic name, the English name under it', async () => {
      await switchLanguage('ar');
      renderDashboard({ ...doctor, first_name_ar: 'دينا', last_name_ar: 'الطبيبة' } as typeof doctor);
      expect(screen.getByRole('heading', { level: 1, name: /مرحباً بعودتك، دينا الطبيبة/ })).toBeInTheDocument();
      expect(screen.getByRole('time')).toHaveAttribute('dateTime', localToday());
      expect(screen.queryByRole('region', { name: 'بطاقتي' })).toBeNull();
    });

    // Owner's report 2026-12-22: a clinic installed from the desktop setup greeted its Owner as *OWNER account* — the
    // stand-in name the bootstrap command invented for a person nobody had named — in English, inside the Arabic
    // interface. The heading reads the person's name when they have one and the plain greeting when they do not.
    it('greets a person who has no name with the plain Arabic greeting, never a stand-in or a role label', async () => {
      await switchLanguage('ar');
      renderDashboard({ ...doctor, first_name: '', last_name: '', first_name_ar: null, last_name_ar: null } as typeof doctor);
      const greeting = screen.getByRole('heading', { level: 1 });
      expect(greeting.textContent).toBe('مرحباً');
      expect(greeting.textContent).not.toMatch(/OWNER|Owner|account|doctor/i);
    });

    it('greets a person who has no name in English with the plain greeting', async () => {
      renderDashboard({ ...doctor, first_name: '', last_name: '', first_name_ar: null, last_name_ar: null } as typeof doctor);
      const greeting = screen.getByRole('heading', { level: 1 });
      expect(greeting.textContent).toBe('Welcome');
      expect(greeting.textContent).not.toMatch(/OWNER|Owner|account/);
    });
  });

  describe("Today's statistics (FR-105)", () => {
    it("counts a doctor's own patients, under the board's day", async () => {
      renderDashboard(doctor);
      const stats = await region('My patients today');
      await waitFor(() => expect(appointmentsApi.todayStats).toHaveBeenCalledWith({ date: localToday() }));
      const figure = (label: string) => within(stats).getByText(label, { selector: 'dt' }).nextElementSibling as HTMLElement;
      await waitFor(() => expect(figure('Booked')).toHaveTextContent('6'));
      expect(figure('Waiting')).toHaveTextContent('2');
      expect(figure('In progress')).toHaveTextContent('1');
      expect(figure('Done')).toHaveTextContent('1');
      expect(figure('No-show')).toHaveTextContent('1');
      expect(figure('New consultations')).toHaveTextContent('5');
      expect(figure('Follow-ups')).toHaveTextContent('1');
    });

    it('counts the branch for the front desk', async () => {
      vi.mocked(appointmentsApi.todayStats).mockResolvedValue(BRANCH_STATS);
      renderDashboard(receptionistUser);
      const stats = await region('The branch today');
      const waiting = screen.getByRole('button', { name: 'Waiting room' });
      const search = screen.getByRole('searchbox', { name: 'Search patients' });
      const greeting = screen.getByRole('heading', { level: 1 });
      expect(greeting.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(search.compareDocumentPosition(waiting) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(waiting.compareDocumentPosition(stats) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(await within(stats).findByText('Awaiting payment', { selector: 'dt' })).toBeVisible();
      expect(within(stats).queryByText('Booked', { selector: 'dt' })).toBeNull();
      await userEvent.click(within(stats).getByRole('button', { name: 'More figures' }));
      await waitFor(() => expect(within(stats).getByText('Booked', { selector: 'dt' }).nextElementSibling).toHaveTextContent('14'));
      expect(screen.queryByRole('region', { name: 'My patients today' })).toBeNull();
    });

    it('reloads the figures with the waiting list, so both say the same', async () => {
      renderDashboard(doctor);
      await waitFor(() => expect(appointmentsApi.todayStats).toHaveBeenCalledTimes(1));
      vi.mocked(appointmentsApi.todayStats).mockResolvedValue({ ...OWN_STATS, waiting: 3 });
      await userEvent.click(screen.getByRole('button', { name: 'Waiting room' }));
      await waitFor(() => expect(appointmentsApi.todayStats).toHaveBeenCalledTimes(2));
      const stats = await region('My patients today');
      await waitFor(() => expect(within(stats).getByText('Waiting', { selector: 'dt' }).nextElementSibling).toHaveTextContent('3'));
    });
  });

  describe('patient search', () => {
    it('finds patients by name and opens a result in the pre-visit panel', async () => {
      renderDashboard(doctor);
      const search = await region('Find a patient');
      await userEvent.type(within(search).getByRole('searchbox', { name: 'Search patients' }), 'sar');
      const results = await within(search).findByRole('list', { name: 'Matching patients' });
      expect(patientsApi.advancedSearch).toHaveBeenCalledWith({ q: 'sar', skip: 0, take: 8 });
      const sara = within(results).getByRole('listitem');
      expect(within(sara).getByText('P-00001')).toBeInTheDocument();
      expect(within(sara).getByRole('link', { name: 'Open file' })).toHaveAttribute('href', '/patients/p1');

      await userEvent.click(within(sara).getByRole('button', { name: /Sara Ali/ }));
      const panel = await screen.findByRole('dialog', { name: 'Before the visit' });
      expect(patientsApi.get).toHaveBeenCalledWith('p1');
      // Smoke walk 1 D1 (FR-113): she is checked in today — her appointment, the doctor card and Start visit, as from her row.
      expect(await within(panel).findByRole('region', { name: 'Treating doctor' })).toHaveTextContent('Dina Doctor');
      const file = within(panel).getByRole('region', { name: 'Visit and file' });
      expect(within(file).getByText('Visit', { selector: 'dt' }).nextElementSibling).toHaveTextContent('Follow-up');
      expect(await within(panel).findByRole('button', { name: 'Open visit' })).toBeInTheDocument();
      expect(within(panel).queryByText(/No appointment today/)).toBeNull();
      // Found on the waiting list already shown: no second read of the day.
      expect(appointmentsApi.today).toHaveBeenCalledTimes(1);
    });

    it('says "No appointment today" only when the day really has none for the patient', async () => {
      const mona = { ...SARA, id: 'p9', patient_number: 'P-00009', first_name: 'Mona', last_name: 'Fahad', first_name_ar: null, last_name_ar: null };
      vi.mocked(patientsApi.advancedSearch).mockResolvedValue({ items: [mona], total: 1, skip: 0, take: 8 });
      vi.mocked(patientsApi.get).mockResolvedValue(mona);
      renderDashboard(receptionistUser);
      await rowOf('Sara Ali');
      const search = await region('Find a patient');
      await userEvent.type(within(search).getByRole('searchbox', { name: 'Search patients' }), 'mona');
      await userEvent.click(await within(search).findByRole('button', { name: /Mona Fahad/ }));
      const panel = await screen.findByRole('dialog', { name: 'Before the visit' });
      // Not on the list shown: the panel asks for the day again before saying so (a booking made since the last refresh).
      expect(await within(panel).findByText(/No appointment today/)).toBeInTheDocument();
      expect(appointmentsApi.today).toHaveBeenCalledTimes(2);
      expect(within(panel).queryByRole('region', { name: 'Treating doctor' })).toBeNull();
    });

    it('finds an appointment booked since the waiting list last loaded', async () => {
      const mona = { ...SARA, id: 'p9', patient_number: 'P-00009', first_name: 'Mona', last_name: 'Fahad', first_name_ar: null, last_name_ar: null };
      vi.mocked(patientsApi.advancedSearch).mockResolvedValue({ items: [mona], total: 1, skip: 0, take: 8 });
      vi.mocked(patientsApi.get).mockResolvedValue(mona);
      renderDashboard(receptionistUser);
      await rowOf('Sara Ali');
      const monaCard = card('a9', { patient: { id: 'p9', name: 'Mona Fahad', name_ar: null, patient_number: 'P-00009', alert_flags: { allergies: false, chronic: false, medications: false, no_show: false } } });
      vi.mocked(appointmentsApi.today).mockResolvedValue(BOARD([...CARDS, monaCard]));
      const search = await region('Find a patient');
      await userEvent.type(within(search).getByRole('searchbox', { name: 'Search patients' }), 'mona');
      await userEvent.click(await within(search).findByRole('button', { name: /Mona Fahad/ }));
      const panel = await screen.findByRole('dialog', { name: 'Before the visit' });
      expect(await within(panel).findByRole('region', { name: 'Treating doctor' })).toHaveTextContent('Dina Doctor');
      expect(within(panel).queryByText(/No appointment today/)).toBeNull();
    });

    it('says when nothing matches, and waits for two characters', async () => {
      vi.mocked(patientsApi.advancedSearch).mockResolvedValue({ items: [], total: 0, skip: 0, take: 8 });
      renderDashboard(receptionistUser);
      const search = await region('Find a patient');
      const box = within(search).getByRole('searchbox', { name: 'Search patients' });
      await userEvent.type(box, 'z');
      expect(within(search).getByText('Type at least 2 characters')).toBeInTheDocument();
      await userEvent.type(box, 'q');
      expect(await within(search).findByText('No matching patients')).toBeInTheDocument();
      expect(patientsApi.advancedSearch).toHaveBeenCalledTimes(1);
    });
  });

  describe('the waiting list (FR-106, FR-107)', () => {
    it('refreshes from its title: a success updates the time, a failure says so and keeps the list', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 9, 2, 9, 5));
      renderDashboard(receptionistUser);
      const list = await region('Waiting room');
      expect(await within(list).findByText('Updated 09:05')).toBeInTheDocument();
      expect(appointmentsApi.today).toHaveBeenCalledWith({});

      vi.setSystemTime(new Date(2026, 9, 2, 9, 12));
      await userEvent.click(within(list).getByRole('button', { name: 'Waiting room' }));
      expect(await within(list).findByText('Updated 09:12')).toBeInTheDocument();
      expect(appointmentsApi.today).toHaveBeenCalledTimes(2);

      vi.mocked(appointmentsApi.today).mockRejectedValueOnce(new ApiError(0, 'Cannot reach the server'));
      vi.setSystemTime(new Date(2026, 9, 2, 9, 20));
      await userEvent.click(within(list).getByRole('button', { name: 'Waiting room' }));
      expect(await within(list).findByRole('alert')).toHaveTextContent('The waiting room could not be refreshed. Showing the list from 09:12.');
      expect(within(list).getByText('Updated 09:12')).toBeInTheDocument();
      expect(within(list).getByRole('article', { name: /Sara Ali/ })).toBeInTheDocument();

      // The next good answer clears the warning.
      vi.setSystemTime(new Date(2026, 9, 2, 9, 25));
      await userEvent.click(within(list).getByRole('button', { name: 'Waiting room' }));
      expect(await within(list).findByText('Updated 09:25')).toBeInTheDocument();
      expect(within(list).queryByRole('alert')).toBeNull();
    });

    it('colours each row by visit category with a text label and a legend', async () => {
      renderDashboard(receptionistUser);
      const list = await region('Waiting room');
      const legend = await within(list).findByRole('list', { name: 'Visit types' });
      expect(within(legend).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['New consultation', 'Follow-up', 'Treatment session', 'Pending classification', 'Emergency']);

      const sara = await rowOf('Sara Ali');
      const omar = await rowOf('Omar Hasan');
      const huda = await rowOf('Huda Saleh');
      expect(sara).toHaveAttribute('data-category', 'follow_up');
      expect(omar).toHaveAttribute('data-category', 'new_consultation');
      expect(huda).toHaveAttribute('data-category', 'emergency');
      expect(sara.className).toContain('bg-visit-followup-bg');
      expect(omar.className).toContain('bg-visit-new-bg');
      expect(huda.className).toContain('bg-visit-emergency-bg');
      // Never colour alone: each row names its category.
      expect(within(sara).getByText('Follow-up')).toBeInTheDocument();
      expect(within(omar).getByText('New consultation')).toBeInTheDocument();
      expect(within(huda).getByText('Emergency')).toBeInTheDocument();
    });

    it('opens the pre-visit panel from a row', async () => {
      renderDashboard(receptionistUser);
      const sara = await rowOf('Sara Ali');
      await userEvent.click(within(sara).getByRole('button', { name: 'Sara Ali' }));
      const panel = await screen.findByRole('dialog', { name: 'Before the visit' });
      expect(await within(panel).findByRole('region', { name: 'Treating doctor' })).toHaveTextContent('Dina Doctor');
      expect(patientsApi.get).toHaveBeenCalledWith('p1');
    });

    it('gives the doctor the shared table and Table / Cards switch', async () => {
      renderDashboard(doctor);
      const list = await region('Waiting room');
      expect(await within(list).findByRole('radio', { name: 'Cards', checked: true })).toBeInTheDocument();
      await userEvent.click(within(list).getByRole('radio', { name: 'Table' }));
      expect(within(list).getByRole('table', { name: 'Waiting room' })).toBeInTheDocument();
      await userEvent.click(within(list).getByRole('radio', { name: 'Cards' }));
      expect(within(list).queryByRole('table', { name: 'Waiting room' })).toBeNull();
      expect(within(list).getByTestId('today-board')).toBeInTheDocument();
    });

    it('shows the list in one column with the provider named on each row', async () => {
      renderDashboard(receptionistUser);
      const list = await region('Waiting room');
      expect(await within(list).findByTestId('today-board')).toHaveAttribute('data-layout', 'stacked');
      expect(within(await rowOf('Omar Hasan')).getByText('Dina Doctor')).toBeInTheDocument();
    });

    it("reception notes N11/N19 (v1.52): the day picker shows another day's list without the desk's actions; Today brings them back", async () => {
      const user = userEvent.setup();
      vi.mocked(appointmentsApi.today).mockImplementation(async (query) => ({ ...BOARD(), date: query?.date ?? localToday() }));
      const today = localToday();
      const yesterday = addDays(today, -1);
      // Owner report 2026-12-23: a visit that was never opened on its own day is opened from that day's board, so the
      // notice names it and still keeps check-in, payments and new visits on today's list.
      const otherDayNotice = /open the visit of a patient who arrived and whose visit was never opened that day, close a visit that is still open, and look up patient files here\. Check-in, payments and new visits are done on today's list\./;
      renderDashboard(receptionistUser);
      const list = await region('Waiting room');
      expect(within(await rowOf('Omar Hasan')).getByRole('button', { name: 'Record intake' })).toBeInTheDocument();
      expect(within(list).queryByRole('button', { name: 'Today' })).toBeNull();

      await user.click(within(list).getByRole('button', { name: 'Previous day' }));
      await waitFor(() => expect(appointmentsApi.today).toHaveBeenLastCalledWith({ date: yesterday }));
      expect(await within(list).findByText(otherDayNotice)).toBeInTheDocument();
      expect(within(list).getByLabelText('Day shown')).toHaveValue(yesterday);
      await waitFor(() => expect(within(list).queryByRole('button', { name: 'Record intake' })).toBeNull());
      // The row still opens the pre-visit panel; the figures stay on today, as their title says.
      expect(within(await rowOf('Omar Hasan')).getByRole('button', { name: 'Omar Hasan' })).toBeInTheDocument();
      expect(vi.mocked(appointmentsApi.todayStats).mock.calls.every(([q]) => q?.date === today)).toBe(true);

      await user.click(within(list).getByRole('button', { name: 'Today' }));
      await waitFor(() => expect(appointmentsApi.today).toHaveBeenLastCalledWith({}));
      expect(within(list).queryByText(otherDayNotice)).toBeNull();
      expect(within(await rowOf('Omar Hasan')).getByRole('button', { name: 'Record intake' })).toBeInTheDocument();
    });

    it('opens the clinic day and keeps its actions when the device has already reached the next day', async () => {
      const clinicDay = addDays(localToday(), -1);
      vi.mocked(appointmentsApi.today).mockResolvedValue({ ...BOARD(), date: clinicDay, today: clinicDay });
      renderDashboard({
        ...receptionistUser,
        permissions: [...receptionistUser.permissions, 'appointments:update'],
        scopes: { ...receptionistUser.scopes, 'appointments:update': 'all' },
      });
      const list = await region('Waiting room');
      await waitFor(() => expect(within(list).getByLabelText('Day shown')).toHaveValue(clinicDay));
      expect(appointmentsApi.today).toHaveBeenCalledWith({});
      expect(within(list).getByRole('button', { name: 'Walk-in' })).toBeInTheDocument();
      expect(within(await rowOf('Omar Hasan')).getByRole('button', { name: 'Call patient' })).toBeInTheDocument();
      expect(within(list).queryByRole('button', { name: 'Today' })).toBeNull();
    });
  });

  it('shows no clinic dashboard to a user without appointment access (025: the welcome page, no placeholder figures)', () => {
    renderDashboard(accountant);
    expect(screen.queryByTestId('clinic-dashboard')).toBeNull();
    expect(screen.getByTestId('welcome-dashboard')).toBeInTheDocument();
    expect(screen.queryByText("Today's Appointments")).toBeNull();
    expect(screen.queryByRole('region', { name: 'Waiting room' })).toBeNull();
    expect(appointmentsApi.today).not.toHaveBeenCalled();
    expect(appointmentsApi.todayStats).not.toHaveBeenCalled();
  });

  /** 025 US1 (FR-003, D5; MVP v1.20 §15 rule 2): Reports Read holders get one card with every figure of the day. */
  describe('Today at a glance (025)', () => {
    beforeEach(() => {
      vi.mocked(reportsApi.dashboard).mockReset().mockResolvedValue(dashboardAnswer({ date: localToday() }));
      vi.mocked(billingApi.toCollect).mockReset().mockResolvedValue({ items: [], count: 0, skip: 0, take: 5, currency: 'SAR', latest: null });
    });

    it('gives the owner Today at a glance in place of the statistics card, reloaded with the waiting list', async () => {
      renderDashboard(ownerWithReports);
      const glance = await region('Today at a glance');
      expect(await within(glance).findByTestId('glance-summary')).toHaveTextContent(/Appointments\s*11/);
      await userEvent.click(within(glance).getByRole('button', { name: 'Show details' }));
      await waitFor(() => expect(within(glance).getByTestId('glance-appointments')).toHaveTextContent('11'));
      expect(reportsApi.dashboard).toHaveBeenCalledWith({ date: localToday(), fresh: false });
      expect(screen.queryByRole('region', { name: 'The branch today' })).toBeNull();
      expect(appointmentsApi.todayStats).not.toHaveBeenCalled();
      expect(await region('Waiting room')).toBeInTheDocument();
      // Each figure is one click from what is behind it.
      expect(within(within(glance).getByTestId('glance-no_show')).getByRole('link')).toHaveAttribute('href', '/reports?tab=appointments&period=today#no-shows');
      expect(within(within(glance).getByTestId('glance-revenue_today')).getByRole('link')).toHaveAttribute('href', '/reports?tab=revenue&period=today');
    });

    it('gives the doctor My day at a glance', async () => {
      renderDashboard({ ...doctorWithReports, ...doctor, permissions: doctorWithReports.permissions, scopes: doctorWithReports.scopes });
      expect(await region('My day at a glance')).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'My patients today' })).toBeNull();
    });

    it('leaves the receptionist\'s statistics card unchanged (no Reports Read)', async () => {
      renderDashboard(receptionistUser);
      expect(await region('The branch today')).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Today at a glance' })).toBeNull();
      expect(reportsApi.dashboard).not.toHaveBeenCalled();
    });
  });
});
