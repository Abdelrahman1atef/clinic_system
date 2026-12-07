import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import { AppointmentsTab } from '../../../components/reports/AppointmentsTab';
import type { ReportTabFilters, ReportTabProps } from '../../../components/reports/reportTabs';
import * as reportsApi from '../../../api/reports';
import * as appointmentsApi from '../../../api/appointments';
import * as messagesApi from '../../../api/messages';
import * as templatesApi from '../../../api/message-templates';
import * as consentApi from '../../../api/consent';
import { renderPage } from '../../render';
import { switchLanguage, t } from '../../setup';
import { TEMPLATES, fakePreview } from '../messages/fixtures';
import { GENERATED_AT, MISSED_ALI, SARA, appointmentsAnswer, noShowsAnswer } from './fixtures';
import { doctorWithReports, ownerWithReports } from './users';

vi.mock('../../../api/reports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/reports')>();
  return { ...actual, appointments: vi.fn(), noShows: vi.fn() };
});
vi.mock('../../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/appointments')>();
  return { ...actual, get: vi.fn(), nextAvailable: vi.fn(), visitCategory: vi.fn() };
});
vi.mock('../../../api/treatment-plans', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/treatment-plans')>()), listForPatient: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 20 })) }));
vi.mock('../../../api/messages');
vi.mock('../../../api/message-templates');
vi.mock('../../../api/consent');

const FILTERS: ReportTabFilters = { from: '2026-10-01', to: '2026-10-03', group_by: 'day', branch_id: null, provider_id: null };

/** Where a link or a navigation led, with its router state. */
const Where = () => {
  const location = useLocation();
  return (
    <>
      <p data-testid="where">{`${location.pathname}${location.search}`}</p>
      <pre data-testid="state">{JSON.stringify(location.state ?? null)}</pre>
    </>
  );
};

const owner = { ...ownerWithReports, permissions: [...ownerWithReports.permissions, 'appointments:read', 'appointments:create', 'patients:read'] };

const render = (props: Partial<ReportTabProps> = {}, user = owner) => {
  const all: ReportTabProps = { filters: FILTERS, scope: 'all', onGenerated: vi.fn(), onError: vi.fn(), onFilter: vi.fn(), ...props };
  renderPage(<AppointmentsTab {...all} />, { route: '/reports', path: '/reports', user, extraRoutes: <Route path="*" element={<Where />} /> });
  return all;
};

const section = (name: string) => screen.findByRole('region', { name });
const rowOf = (container: HTMLElement, text: string | RegExp) =>
  within(container)
    .getAllByText(text)
    .map((el) => el.closest('tr'))
    .find((row): row is HTMLTableRowElement => row !== null) as HTMLElement;
const stat = (label: string) =>
  screen.getAllByText(label).find((el) => el.nextElementSibling?.getAttribute('dir') === 'ltr')?.parentElement as HTMLElement;

const APPOINTMENT = {
  id: 'a1', branch_id: 'b1', patient_id: MISSED_ALI.id, provider_id: SARA.id, room_id: null, service_id: 's1', appointment_number: 'APT-00321', date: '2026-10-03',
  start_time: '10:30', end_time: '11:00', duration: 30, type: 'follow_up', status: 'no_show', priority: 'normal', chief_complaint: null, notes: 'Bring X-rays',
  check_in_time: null, check_out_time: null, cancellation_reason: null, source: 'phone', rescheduled_from: null, rebooked_from: null, created_at: '', updated_at: '',
  patient: { id: MISSED_ALI.id, patient_number: MISSED_ALI.patient_number, first_name: 'Ali', last_name: 'Saleh', first_name_ar: null, last_name_ar: null, phone: MISSED_ALI.phone, no_show_count: 4, no_show_flag: true },
  provider: { id: SARA.id, first_name: 'Sara', last_name: 'Ali', first_name_ar: null, last_name_ar: null, specialty: null },
  room: null,
  service: { id: 's1', name: 'Filling', duration: 30 },
} as appointmentsApi.Appointment;

/**
 * 025 US4 (FR-019–FR-022; contracts/ui.md *AppointmentsTab*): the totals with rates as percentages and their change in
 * points, the trend beside its table, *By status* with the moves apart, *By doctor*, *Reminders* (or the day they start),
 * the no-show list (*Rebook* hands the booking dialog the patient, provider and link; *Message*), *Repeated no-shows*.
 */
describe('<AppointmentsTab>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(reportsApi.appointments).mockReset().mockResolvedValue(appointmentsAnswer());
    vi.mocked(reportsApi.noShows).mockReset().mockResolvedValue(noShowsAnswer());
    vi.mocked(appointmentsApi.get).mockReset().mockResolvedValue(APPOINTMENT);
    vi.mocked(appointmentsApi.nextAvailable).mockReset().mockResolvedValue({ date: '2026-10-11', start_time: '09:30', end_time: '10:00', duration: 30 });
    vi.mocked(appointmentsApi.visitCategory).mockReset().mockResolvedValue({ category: 'new_consultation', anchor: null, follow_ups_since: 0, last_follow_up_date: null, window_days: 14 });
    vi.mocked(templatesApi.list).mockReset().mockResolvedValue(TEMPLATES);
    vi.mocked(messagesApi.preview).mockReset().mockImplementation(fakePreview());
    vi.mocked(consentApi.get).mockReset().mockResolvedValue({
      whatsapp_opt_in: true, sms_opt_in: true, email_opt_in: true, marketing_opt_in: false, consent_date: null, updated_by: null, marketing_method: null,
      marketing_changed_at: null, marketing_changed_by: null, recorded: false,
    });
  });

  it('shows the totals with the rates as percentages and their change in points (FR-019)', async () => {
    const props = render();
    await waitFor(() => expect(stat('No-show rate')).toBeTruthy());
    expect(reportsApi.appointments).toHaveBeenCalledWith({ from: '2026-10-01', to: '2026-10-03', group_by: 'day', branch_id: undefined, provider_id: undefined, fresh: false });
    expect(stat('Appointments')).toHaveTextContent('95');
    expect(stat('Appointments')).toHaveTextContent(/▲ Up 8%/);
    expect(stat('No-show rate')).toHaveTextContent('10%');
    expect(stat('No-show rate')).toHaveTextContent(/▼ Down 2\.5 pts/);
    expect(stat('No-show rate')).toHaveTextContent('of 80 settled appointments');
    expect(stat('Cancellation rate')).toHaveTextContent('15%');
    expect(stat('Rescheduled')).toHaveTextContent('5');
    expect(stat('Rescheduled')).toHaveTextContent('2 not closed');
    // The not closed lead to the list view on the period.
    expect(screen.getByRole('link', { name: /Rescheduled/ })).toHaveAttribute('href', '/appointments?view=list&date=2026-10-01&to=2026-10-03');
    await waitFor(() => expect(props.onGenerated).toHaveBeenLastCalledWith(GENERATED_AT, expect.any(Function)));
  });

  it('shows "—" for rates with nothing settled (§21 Reporting #1)', async () => {
    vi.mocked(reportsApi.appointments).mockResolvedValue(appointmentsAnswer({ settled: 0, not_closed: 0, no_show_rate: null, cancellation_rate: null, previous: null }));
    render();
    await waitFor(() => expect(stat('No-show rate')).toBeTruthy());
    expect(stat('No-show rate')).toHaveTextContent('—');
    expect(stat('Cancellation rate')).toHaveTextContent('—');
    expect(screen.queryByRole('link', { name: /Rescheduled/ })).toBeNull();
  });

  it('draws the trend beside its table and counts by status with the moves apart', async () => {
    render();
    const trend = await section('Completed, cancelled and no-shows');
    expect(within(trend).getByRole('img', { name: /Completed, cancelled and no-shows, 1\s?–\s?3 Oct/ })).toBeInTheDocument();
    expect(rowOf(trend, '1 Oct')).toHaveTextContent('40');
    expect(rowOf(trend, 'Total')).toHaveTextContent('95');
    const statuses = await section('By status');
    expect(rowOf(statuses, 'Completed')).toHaveTextContent('58');
    expect(rowOf(statuses, 'No-show')).toHaveTextContent('8');
    expect(rowOf(statuses, 'Rescheduled')).toHaveTextContent('5');
    expect(rowOf(statuses, 'Settled')).toHaveTextContent('80');
    expect(within(rowOf(statuses, 'Not closed')).getByRole('link')).toHaveAttribute('href', '/appointments?view=list&date=2026-10-01&to=2026-10-03');
  });

  it('lists each doctor with their rates; a name filters the page (FR-020)', async () => {
    const props = render();
    const doctors = await section('By doctor');
    expect(rowOf(doctors, 'Sara Ali')).toHaveTextContent('12.8%');
    expect(rowOf(doctors, 'Omar Hasan')).toHaveTextContent('Inactive');
    await userEvent.click(within(doctors).getByRole('button', { name: 'Sara Ali' }));
    expect(props.onFilter).toHaveBeenCalledWith({ provider_id: SARA.id });
  });

  it('gives the doctor no By doctor table', async () => {
    render({ scope: 'summary' }, doctorWithReports);
    await section('By status');
    expect(screen.queryByRole('region', { name: 'By doctor' })).toBeNull();
  });

  it('shows the no-show rate with and without a reminder (FR-021)', async () => {
    render();
    const reminders = await section('Reminders');
    expect(rowOf(reminders, 'With a reminder')).toHaveTextContent(/50\s*4%/);
    expect(rowOf(reminders, 'Without a reminder')).toHaveTextContent(/30\s*20%/);
  });

  it('says when reminder figures start for a period before them (§21 Reporting #18)', async () => {
    vi.mocked(reportsApi.appointments).mockResolvedValue(
      appointmentsAnswer({ reminders: { available: false, since: '2026-10-08', reminded: null, reminded_no_show_rate: null, not_reminded: null, not_reminded_no_show_rate: null } })
    );
    render();
    const reminders = await section('Reminders');
    expect(within(reminders).getByText('Reminder figures start on 8 Oct 2026.')).toBeInTheDocument();
    expect(within(reminders).queryByRole('table')).toBeNull();
  });

  it('lists the no-shows with the patient\'s count, the rebooking, and the repeat patients (FR-022)', async () => {
    render();
    const list = await section('No-shows');
    await waitFor(() => expect(within(list).getByText('Ali Saleh')).toBeInTheDocument());
    expect(reportsApi.noShows).toHaveBeenCalledWith({ from: '2026-10-01', to: '2026-10-03', branch_id: undefined, provider_id: undefined, skip: 0, take: 20, fresh: false });
    const ali = rowOf(list, 'Ali Saleh');
    expect(within(ali).getByRole('link', { name: 'Ali Saleh' })).toHaveAttribute('href', `/patients/${MISSED_ALI.id}`);
    expect(within(ali).getByText('+966500000007')).toHaveAttribute('dir', 'ltr');
    expect(within(ali).getByText('4')).toBeInTheDocument();
    const huda = rowOf(list, 'Huda Nasser');
    expect(huda).toHaveTextContent('2026-10-12');
    expect(huda).toHaveTextContent('Confirmed');
    expect(within(huda).queryByRole('button', { name: 'Rebook' })).toBeNull();
    const repeat = await section('Repeated no-shows');
    expect(rowOf(repeat, 'Ali Saleh')).toHaveTextContent('2026-10-03');
  });

  it('rebooks a missed appointment: the booking opens with the patient, provider, link and next free time (FR-022)', async () => {
    render();
    const list = await section('No-shows');
    const ali = await waitFor(() => rowOf(list, 'Ali Saleh'));
    await userEvent.click(within(ali).getByRole('button', { name: 'Rebook' }));
    expect(await screen.findByTestId('where')).toHaveTextContent(/^\/appointments$/);
    expect(appointmentsApi.get).toHaveBeenCalledWith('a1');
    const state = JSON.parse(screen.getByTestId('state').textContent ?? 'null');
    expect(state).toMatchObject({
      bookPatient: { id: MISSED_ALI.id },
      providerId: SARA.id,
      serviceId: 's1',
      duration: 30,
      notes: 'Bring X-rays',
      rebookedFrom: { id: 'a1', number: 'APT-00321' },
      date: '2026-10-11',
      startTime: '09:30',
    });
  });

  it('offers no Rebook without Appointments Create', async () => {
    render({}, { ...owner, permissions: owner.permissions.filter((p) => p !== 'appointments:create') });
    const list = await section('No-shows');
    await waitFor(() => expect(within(list).getByText('Ali Saleh')).toBeInTheDocument());
    expect(within(list).queryByRole('button', { name: 'Rebook' })).toBeNull();
  });

  it('opens 023\'s send dialog from Message', async () => {
    render();
    const list = await section('No-shows');
    const ali = await waitFor(() => rowOf(list, 'Ali Saleh'));
    await userEvent.click(within(ali).getByRole('button', { name: 'Message' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Send a message to Ali Saleh' }));
    expect(dialog.getByText(/^About appointment APT-00321 on 2026-10-03/)).toBeInTheDocument();
  });

  it('scrolls to the no-show list when the address names it (the dashboard\'s No-shows tile, US1 scenario 6)', async () => {
    const scrollIntoView = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const all: ReportTabProps = { filters: FILTERS, scope: 'all', onGenerated: vi.fn(), onError: vi.fn(), onFilter: vi.fn() };
      renderPage(<AppointmentsTab {...all} />, { route: '/reports?tab=appointments&period=today#no-shows', path: '/reports', user: owner });
      const list = await section('No-shows');
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
      expect(list.closest('#no-shows')).not.toBeNull();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('pages the no-show list', async () => {
    vi.mocked(reportsApi.noShows).mockResolvedValue(noShowsAnswer({ total: 45 }));
    render();
    const list = await section('No-shows');
    await userEvent.click(await within(list).findByRole('button', { name: '3' }));
    await waitFor(() => expect(reportsApi.noShows).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 40, take: 20 })));
  });

  it('hands the page a refresh that recomputes the report and the no-show list', async () => {
    const props = render();
    await waitFor(() => expect(reportsApi.noShows).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(props.onGenerated).toHaveBeenLastCalledWith(GENERATED_AT, expect.any(Function)));
    const refresh = vi.mocked(props.onGenerated).mock.calls.at(-1)![1] as () => void;
    refresh();
    await waitFor(() => expect(reportsApi.appointments).toHaveBeenLastCalledWith(expect.objectContaining({ fresh: true })));
    await waitFor(() => expect(reportsApi.noShows).toHaveBeenLastCalledWith(expect.objectContaining({ fresh: true })));
  });

  it('reports a failed first load to the page', async () => {
    const failure = new Error('boom');
    vi.mocked(reportsApi.appointments).mockRejectedValue(failure);
    const props = render();
    await waitFor(() => expect(props.onError).toHaveBeenCalledWith(failure));
    expect(await screen.findByText(t('reports.load_failed'))).toBeInTheDocument();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    render();
    expect(await screen.findByRole('region', { name: 'حسب الحالة' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'تكرار عدم الحضور' })).toBeInTheDocument();
  });
});
