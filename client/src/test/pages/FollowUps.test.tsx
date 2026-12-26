import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import FollowUps from '../../pages/FollowUps';
import { AppRoutes } from '../../App';
import { followUpsApi, type FollowUpPage, type FollowUpRow } from '../../api/follow-ups';
import * as providersApi from '../../api/providers';
import { visibleSections, visibleWorkspaceTabs } from '../../layout/navigation';
import { renderPage } from '../render';
import { accountantLike, makeRow } from './followUps.fixtures';
import { adminUser, assistantUser, doctorUser, makeApiError, receptionistUser } from '../mocks/api';
import { addDays, dateLocale, localToday } from '../../utils/date';
import { switchLanguage } from '../setup';

// 031: the dashboard's onboarding card — a clinic that did not sign up on its own shows none.
vi.mock('../../api/onboarding', () => ({ onboarding: vi.fn(() => Promise.resolve({ hidden: false, signup_at: null, first_appointment_at: null, minutes_to_first_appointment: null, items: [] })), hideOnboarding: vi.fn() }));
vi.mock('../../api/organizations', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/organizations')>()), fetchLogo: vi.fn(async () => { throw new Error('No logo'); }) }));
vi.mock('../../api/alerts', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/alerts')>()), alertsApi: { list: vi.fn(async () => ({ count: 0, items: [] })) } }));
vi.mock('../../api/notifications', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/notifications')>()), notificationsApi: { list: vi.fn(async () => ({ items: [], total: 0, skip: 0, take: 10, unread_count: 0, next_cursor: null })), markRead: vi.fn(), markAllRead: vi.fn() } }));
vi.mock('../../api/auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/auth')>()), memberships: vi.fn(async () => []), tenantStatus: vi.fn(async () => ({ status: 'active' })) }));
vi.mock('../../api/dev-clock', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/dev-clock')>()), getClock: vi.fn(async () => { throw new Error('Development clock is not enabled in this fixture'); }) }));
vi.mock('../../api/follow-ups', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/follow-ups')>();
  const fns = { list: vi.fn() };
  return { ...actual, ...fns, followUpsApi: fns };
});
vi.mock('../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/providers')>();
  return { ...actual, list: vi.fn() };
});

const today = localToday();
const page = (items: FollowUpRow[], over: Partial<FollowUpPage> = {}): FollowUpPage => ({ items, total: items.length, skip: 0, take: 20, ...over });

const overdue = makeRow({ id: 'e1', follow_up_date: addDays(today, -3), overdue: true, follow_up_notes: 'Review the filling on the lower left molar and check the bite again' });
const booked = makeRow({
  id: 'e2', follow_up_date: addDays(today, 5),
  patient: { id: 'p2', patient_number: 'P-00002', first_name: 'Bilal', last_name: 'Hasan', first_name_ar: 'بلال', last_name_ar: 'حسن', phone: '+966500000002' },
  booking: { appointment_id: 'a9', date: addDays(today, 6), start_time: '10:30' },
});
const noDate = makeRow({
  id: 'e3', follow_up_date: null, follow_up_notes: null,
  patient: { id: 'p3', patient_number: 'P-00003', first_name: 'Nada', last_name: 'Saleh', first_name_ar: null, last_name_ar: null, phone: '+966500000003' },
  provider: { id: 'u9', first_name: 'Omar', last_name: 'Ortho' },
});

const fmt = (date: string, lng = 'en-GB') => new Date(`${date}T00:00:00Z`).toLocaleDateString(lng, { timeZone: 'UTC', dateStyle: 'medium' });

/** Shows where *Book follow-up* landed and what it carried. */
const BookingProbe = () => <pre data-testid="booking-state">{JSON.stringify(useLocation().state)}</pre>;

const renderFollowUps = (user: typeof adminUser = receptionistUser) =>
  renderPage(<FollowUps />, { route: '/follow-ups', path: '/follow-ups', user, extraRoutes: <Route path="/appointments" element={<BookingProbe />} /> });

const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;

/** contracts/ui.md §6 — the follow-up list (020 US3). */
describe('<FollowUps>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(followUpsApi.list).mockReset().mockResolvedValue(page([overdue, booked, noDate]));
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([
      { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, email: '', specialty: null, branch_id: 'br1' },
      { id: 'u9', first_name: 'Omar', last_name: 'Ortho', first_name_ar: null, last_name_ar: null, email: '', specialty: null, branch_id: 'br1' },
    ]);
  });

  it('lists the rows with patient, provider, date, note and booking state', async () => {
    renderFollowUps();
    expect(await screen.findByRole('heading', { name: 'Follow-ups', level: 1 })).toBeInTheDocument();
    expect(await screen.findByText('Sara Ali')).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['#', 'Patient', 'Provider', 'Follow-up date', 'Note', 'Booking', 'Actions']);

    const first = within(rowOf('Sara Ali'));
    expect(first.getByRole('link', { name: 'Sara Ali' })).toHaveAttribute('href', '/patients/p1');
    expect(first.getByText('P-00001')).toBeInTheDocument();
    expect(first.getByText('+966500000001')).toHaveAttribute('dir', 'ltr');
    expect(first.getByText('Dina Doctor')).toBeInTheDocument();
    expect(first.getByText(fmt(addDays(today, -3)))).toBeInTheDocument();
    expect(first.getByText('Overdue')).toBeInTheDocument();
    const note = first.getByText(/Review the filling on the lower left molar/);
    expect(note).toHaveAttribute('title', overdue.follow_up_notes);
    expect(note.className).toContain('line-clamp-2');
    expect(first.getByText('Not booked')).toBeInTheDocument();

    const second = within(rowOf('Bilal Hasan'));
    expect(second.queryByText('Overdue')).toBeNull();
    expect(second.getByText('Booked')).toBeInTheDocument();
    expect(second.getByText(`On ${fmt(addDays(today, 6))}`)).toBeInTheDocument();

    const third = within(rowOf('Nada Saleh'));
    expect(third.getByText('No date')).toBeInTheDocument();
    expect(third.getByText('Omar Ortho')).toBeInTheDocument();
    expect(third.getByText('Not booked')).toBeInTheDocument();
    expect(followUpsApi.list).toHaveBeenCalledWith({ skip: 0, take: 20 });
  });

  it('shows no visit link or clinical content', async () => {
    renderFollowUps(adminUser);
    await screen.findByText('Sara Ali');
    expect(document.querySelector('a[href*="/encounters"]')).toBeNull();
  });

  it('shows patient names without a link to a user who cannot read patients', async () => {
    renderFollowUps({ ...receptionistUser, permissions: receptionistUser.permissions.filter((p) => p !== 'patients:read') });
    expect(await screen.findByText('Sara Ali')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Sara Ali' })).toBeNull();
  });

  describe('filters', () => {
    it('filters by provider for a full-scope user', async () => {
      const user = userEvent.setup();
      renderFollowUps();
      await screen.findByText('Sara Ali');
      const filter = await screen.findByRole('combobox', { name: 'Provider' });
      await waitFor(() => expect(within(filter).getByRole('option', { name: 'Omar Ortho' })).toBeInTheDocument());
      await user.selectOptions(filter, 'u9');
      await waitFor(() => expect(followUpsApi.list).toHaveBeenLastCalledWith({ provider_id: 'u9', skip: 0, take: 20 }));
      await user.selectOptions(filter, '');
      await waitFor(() => expect(followUpsApi.list).toHaveBeenLastCalledWith({ skip: 0, take: 20 }));
    });

    it('hides the provider filter from an own-scope user and never loads the providers', async () => {
      renderFollowUps(doctorUser);
      await screen.findByText('Sara Ali');
      expect(screen.queryByRole('combobox', { name: 'Provider' })).toBeNull();
      expect(providersApi.list).not.toHaveBeenCalled();
    });

    it('sends not_booked and older from their chips', async () => {
      const user = userEvent.setup();
      renderFollowUps();
      await screen.findByText('Sara Ali');
      const notBooked = screen.getByRole('button', { name: 'Not booked', pressed: false });
      await user.click(notBooked);
      await waitFor(() => expect(followUpsApi.list).toHaveBeenLastCalledWith({ not_booked: true, skip: 0, take: 20 }));
      expect(screen.getByRole('button', { name: 'Not booked', pressed: true })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Older', pressed: false }));
      await waitFor(() => expect(followUpsApi.list).toHaveBeenLastCalledWith({ not_booked: true, older: true, skip: 0, take: 20 }));

      await user.click(screen.getByRole('button', { name: 'Not booked', pressed: true }));
      await waitFor(() => expect(followUpsApi.list).toHaveBeenLastCalledWith({ older: true, skip: 0, take: 20 }));
    });
  });

  describe('Book follow-up', () => {
    const bookingState = async () => JSON.parse((await screen.findByTestId('booking-state')).textContent ?? 'null');

    it('is offered only on rows that are not booked', async () => {
      renderFollowUps();
      await screen.findByText('Sara Ali');
      expect(within(rowOf('Sara Ali')).getByRole('button', { name: 'Book follow-up: Sara Ali' })).toBeInTheDocument();
      expect(within(rowOf('Nada Saleh')).getByRole('button', { name: 'Book follow-up: Nada Saleh' })).toBeInTheDocument();
      expect(within(rowOf('Bilal Hasan')).queryByRole('button', { name: /Book follow-up/ })).toBeNull();
    });

    it('is not offered without appointments:create', async () => {
      renderFollowUps({ ...receptionistUser, permissions: receptionistUser.permissions.filter((p) => p !== 'appointments:create') });
      await screen.findByText('Sara Ali');
      expect(screen.queryByRole('button', { name: /Book follow-up/ })).toBeNull();
    });

    it('opens the booking with the patient, provider, type Follow-up and the follow-up date', async () => {
      const user = userEvent.setup();
      const future = makeRow({ id: 'e4', follow_up_date: addDays(today, 9) });
      vi.mocked(followUpsApi.list).mockResolvedValue(page([future]));
      renderFollowUps();
      await user.click(await screen.findByRole('button', { name: 'Book follow-up: Sara Ali' }));
      expect(await bookingState()).toEqual({ bookPatient: future.patient, date: addDays(today, 9), providerId: 'u2', type: 'follow_up' });
    });

    it('opens the booking on today for an overdue row', async () => {
      const user = userEvent.setup();
      renderFollowUps();
      await user.click(await screen.findByRole('button', { name: 'Book follow-up: Sara Ali' }));
      expect(await bookingState()).toEqual({ bookPatient: overdue.patient, date: today, providerId: 'u2', type: 'follow_up' });
    });

    it('opens the booking on today for a row without a date', async () => {
      const user = userEvent.setup();
      renderFollowUps();
      await user.click(await screen.findByRole('button', { name: 'Book follow-up: Nada Saleh' }));
      expect(await bookingState()).toEqual({ bookPatient: noDate.patient, date: today, providerId: 'u9', type: 'follow_up' });
    });
  });

  describe('states', () => {
    it('shows a skeleton while loading, then the empty state', async () => {
      let resolve: (value: FollowUpPage) => void = () => undefined;
      vi.mocked(followUpsApi.list).mockReturnValue(new Promise((r) => { resolve = r; }));
      renderFollowUps();
      expect(await screen.findByText('Loading...')).toBeInTheDocument();
      resolve(page([]));
      expect(await screen.findByText('No follow-ups to book')).toBeInTheDocument();
      expect(screen.queryByText('Loading...')).toBeNull();
    });

    it('shows the failure with Retry, and loads again', async () => {
      const user = userEvent.setup();
      vi.mocked(followUpsApi.list).mockRejectedValueOnce(makeApiError(500, 'Server exploded'));
      renderFollowUps();
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('The follow-up list could not be loaded');
      expect(alert).toHaveTextContent('Server exploded');
      await user.click(within(alert).getByRole('button', { name: 'Retry' }));
      expect(await screen.findByText('Sara Ali')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(followUpsApi.list).toHaveBeenCalledTimes(2);
    });

    it('paginates', async () => {
      const user = userEvent.setup();
      vi.mocked(followUpsApi.list).mockResolvedValue(page([overdue], { total: 45 }));
      renderFollowUps();
      await screen.findByText('Sara Ali');
      await user.click(screen.getByRole('button', { name: '2' }));
      await waitFor(() => expect(followUpsApi.list).toHaveBeenLastCalledWith({ skip: 20, take: 20 }));
      // A filter change goes back to the first page.
      await user.click(screen.getByRole('button', { name: 'Older', pressed: false }));
      await waitFor(() => expect(followUpsApi.list).toHaveBeenLastCalledWith({ older: true, skip: 0, take: 20 }));
    });
  });

  it('renders in Arabic with Arabic patient names and dates', async () => {
    await switchLanguage('ar');
    renderFollowUps();
    expect(await screen.findByRole('heading', { name: 'المتابعات', level: 1 })).toBeInTheDocument();
    expect(await screen.findByText('بلال حسن')).toBeInTheDocument();
    expect(screen.getByText('متأخرة')).toBeInTheDocument();
    expect(screen.getByText(fmt(addDays(today, -3), dateLocale('ar')))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'حجز متابعة: Sara Ali' })).toBeInTheDocument();
  });
});

describe('Follow-ups navigation and route (FR-015)', () => {
  const navOf = (user: typeof adminUser) => visibleSections((pairs) => pairs.some((p) => user.permissions.includes(p))).flatMap((s) => s.items.map((i) => i.to));

  beforeEach(() => {
    vi.mocked(followUpsApi.list).mockReset().mockResolvedValue(page([]));
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([]);
  });

  // Reception walk (2026-10-19): Follow-ups moved from the menu into the dashboard workspace tabs, after Waitlist.
  it('is a dashboard workspace tab after Waitlist, only with follow_ups:read', () => {
    const tabsOf = (user: { permissions: string[] }) => visibleWorkspaceTabs((pairs) => pairs.some((p) => user.permissions.includes(p))).map((tab) => tab.to);
    const owner = tabsOf(adminUser);
    expect(owner.indexOf('/follow-ups')).toBe(owner.indexOf('/waitlist') + 1);
    expect(tabsOf(receptionistUser)).toContain('/follow-ups');
    expect(tabsOf(doctorUser)).toContain('/follow-ups');
    expect(tabsOf(assistantUser)).not.toContain('/follow-ups');
    expect(tabsOf(accountantLike)).not.toContain('/follow-ups');
    expect(navOf(adminUser)).not.toContain('/follow-ups');
  });

  it('opens the page at /follow-ups for a holder of follow_ups:read', async () => {
    renderPage(<AppRoutes />, { route: '/follow-ups', path: '*', user: receptionistUser });
    // The page is a lazy chunk: give the import time on a loaded machine.
    expect(await screen.findByRole('heading', { name: 'Follow-ups', level: 1 }, { timeout: 10000 })).toBeInTheDocument();
    expect(await screen.findByText('No follow-ups to book')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Follow-ups/ })).toHaveAttribute('aria-current', 'page');
  });

  it('sends a user without the right to the dashboard, with no request and no nav entry', async () => {
    renderPage(<AppRoutes />, { route: '/follow-ups', path: '*', user: assistantUser });
    // The dashboard is current in the menu (and its workspace tab — two links, one name).
    await waitFor(() => expect(screen.getAllByRole('link', { name: /Dashboard/ }).some((link) => link.getAttribute('aria-current') === 'page')).toBe(true));
    expect(screen.queryByRole('heading', { name: 'Follow-ups', level: 1 })).toBeNull();
    expect(screen.queryByRole('link', { name: /Follow-ups/ })).toBeNull();
    expect(followUpsApi.list).not.toHaveBeenCalled();
  });
});
