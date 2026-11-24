import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import WaitingTable from '../../../components/appointments/WaitingTable';
import * as appointmentsApi from '../../../api/appointments';
import * as encountersApi from '../../../api/encounters';
import { renderPage } from '../../render';
import { doctorUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';
import { localToday } from '../../../utils/date';
import { deskUser, waitingCard } from './waitingFixtures';

vi.mock('../../../api/appointments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/appointments')>()), call: vi.fn(), checkIn: vi.fn() }));
vi.mock('../../../api/invoices');
vi.mock('../../../api/encounters', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/encounters')>()), complete: vi.fn() }));

const today = localToday();
const rows = () => screen.getAllByRole('row').slice(1);
const renderTable = (cards: appointmentsApi.TodayCard[], o: { user?: typeof deskUser | typeof doctorUser; readOnly?: boolean; onChanged?: () => void } = {}) =>
  renderPage(<WaitingTable cards={cards} boardDate={today} now={Date.now()} readOnly={o.readOnly} onChanged={o.onChanged ?? vi.fn()} />, { user: o.user ?? deskUser });

/** 041 (MVP v1.40 §8 rule 27; spec US2, US3, US4): the waiting room as one table ordered by ticket. */
describe('<WaitingTable>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(appointmentsApi.call).mockReset();
  });

  const four = () => [
    waitingCard('c', 'checked_in', { ticket: 3 }),
    waitingCard('a', 'awaiting_payment', { ticket: 1 }),
    waitingCard('d', 'in_progress', { ticket: null }),
    waitingCard('b', 'completed', { ticket: 2 }),
  ];

  it('orders the arrivals by ticket (none last) and shows every column', () => {
    renderTable(four());
    const headers = screen.getAllByRole('columnheader').map((header) => header.textContent);
    expect(headers.slice(0, 8)).toEqual(['Ticket', 'Actions', 'File no.', 'Patient', 'Visit date and time', 'Doctor / room', 'Visit', 'File type']);
    expect(headers.slice(8)).toEqual(expect.arrayContaining(['Opened by', 'Arrived', 'Waiting', 'Status', 'Payment', 'Checked in by']));
    expect(rows().map((r) => within(r).getAllByRole('cell')[0].firstElementChild?.textContent)).toEqual(['1', '2', '3', '—']);
    const waiting = rows()[2];
    // FR-025: the name and file number have their own columns and, for narrow screens, a copy under the ticket (CSS shows one).
    expect(within(waiting).getAllByText('P-c')).toHaveLength(2);
    expect(within(waiting).getAllByText('Patient c')).toHaveLength(2);
    const ticketCell = within(waiting).getAllByRole('cell')[0];
    expect(within(ticketCell).getByText('Patient c')).toHaveClass('sm:hidden');
    expect(within(waiting).getByText(/Dina Doctor/)).toBeInTheDocument();
    expect(within(waiting).getByText(/Room 1/)).toBeInTheDocument();
    expect(within(waiting).getByText('New consultation')).toBeInTheDocument();
    expect(within(waiting).getByText(/12 min/)).toBeInTheDocument();
    expect(within(waiting).getByText('Rana Reception · R-07')).toBeInTheDocument();
  });

  it('shows the booked time before opening a visit and distinguishes an unopened visit', () => {
    renderTable([waitingCard('a', 'checked_in')]);
    const row = rows()[0];
    expect(within(row).getAllByRole('cell')[4]).toHaveTextContent(/0?9:00/);
    expect(within(row).getByText('Not started')).toBeInTheDocument();
    expect(within(row).queryByText('Invalid Date')).toBeNull();
  });
  it('filters by status with counts', async () => {
    const user = userEvent.setup();
    renderTable(four());
    await user.click(screen.getByRole('radio', { name: /^Waiting/ }));
    expect(rows()).toHaveLength(1);
    expect(screen.getByRole('radio', { name: /^Waiting/ })).toHaveTextContent('1');
    await user.click(screen.getByRole('radio', { name: /^All/ }));
    expect(rows()).toHaveLength(4);
  });

  it('offers the actions the status and the user allow, each with a name; the rest under More', async () => {
    const user = userEvent.setup();
    renderTable(four());
    const waiting = within(rows()[2]);
    expect(waiting.getByRole('button', { name: 'Call patient' })).toBeInTheDocument();
    expect(waiting.getByRole('button', { name: 'Open patient' })).toBeInTheDocument();
    expect(within(rows()[0]).getByRole('button', { name: 'Take payment' })).toBeInTheDocument();
    expect(within(rows()[0]).queryByRole('button', { name: 'Call patient' })).toBeNull();
    await user.click(waiting.getByRole('button', { name: 'More actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Record intake' })).toBeInTheDocument();
  });

  it('a doctor starts the visit of their own waiting patient from the row', () => {
    renderTable([waitingCard('w', 'checked_in', { ticket: 4 })], { user: { ...doctorUser, permissions: [...doctorUser.permissions, 'appointments:update'], scopes: { ...doctorUser.scopes, 'appointments:update': 'own' } } });
    expect(screen.getByRole('button', { name: 'Open visit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Call patient' })).toBeInTheDocument();
  });

  // 051 (MVP v1.49 §8 rule 27; spec FR-003): the doctor's table opens on the visits still open; reception keeps every status.
  it("a doctor's table opens on Open, beside Closed visits (n) and All; a closed visit opens from there", async () => {
    const user = userEvent.setup();
    renderTable(four(), { user: doctorUser });
    expect(screen.getByRole('radio', { name: /^Open/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: /^Open/ })).toHaveTextContent('3');
    expect(screen.getByRole('radio', { name: /^Closed visits/ })).toHaveTextContent('1');
    expect(screen.queryByRole('radio', { name: /^Waiting/ })).toBeNull();
    expect(rows()).toHaveLength(3);
    expect(screen.queryByText('Patient b', { selector: 'span' })).toBeNull();

    await user.click(screen.getByRole('radio', { name: /^Closed visits/ }));
    expect(rows()).toHaveLength(1);
    expect(within(rows()[0]).getByRole('button', { name: 'Open visit' })).toBeInTheDocument();
    expect(within(rows()[0]).queryByRole('button', { name: 'Close visit' })).toBeNull();
    await user.click(screen.getByRole('radio', { name: /^All/ }));
    expect(rows()).toHaveLength(4);
  });

  it('reception keeps All and the per-status filters (its payment actions live on Done rows)', () => {
    renderTable(four());
    expect(screen.getByRole('radio', { name: /^All/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: /^Done/ })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /^Open/ })).toBeNull();
    expect(screen.queryByRole('radio', { name: /^Closed visits/ })).toBeNull();
    expect(rows()).toHaveLength(4);
  });

  it('Call marks the patient called and reloads; a called row shows the time and the count', async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    vi.mocked(appointmentsApi.call).mockResolvedValue({} as never);
    renderTable([waitingCard('w', 'checked_in', { ticket: 4, calledAt: '2026-10-24T07:42:00.000Z', callCount: 2 })], { onChanged });
    expect(screen.getByText(/Called/)).toBeInTheDocument();
    expect(screen.getByText('×2')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Call patient' }));
    await waitFor(() => expect(appointmentsApi.call).toHaveBeenCalledWith('w'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  // Clinic feedback 2026-10-30 (MVP v1.52 §8 rule 27): another day's visits keep *Open visit*, *Close visit* and *Patient file* —
  // nothing that checks in, calls, starts a visit or takes money.
  it("another day keeps the visits' Open visit, Close visit and Patient file, and nothing else", async () => {
    const user = userEvent.setup();
    renderTable(four(), { user: doctorUser, readOnly: true });
    await user.click(screen.getByRole('radio', { name: /^All/ }));
    const [awaiting, done, waiting, inChair] = rows().map((r) => within(r));
    expect(inChair.getByRole('button', { name: 'Open visit' })).toBeInTheDocument();
    expect(inChair.getByRole('button', { name: 'Close visit' })).toBeInTheDocument();
    expect(done.getByRole('button', { name: 'Open visit' })).toBeInTheDocument();
    expect(done.queryByRole('button', { name: 'Close visit' })).toBeNull();
    // A patient checked in that day without a visit: no visit is started from another day's list.
    expect(waiting.queryByRole('button', { name: 'Open visit' })).toBeNull();
    for (const row of [awaiting, done, waiting, inChair]) expect(row.getByRole('button', { name: 'Open patient' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Call patient' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Take payment' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
  });

  it("closes another day's open visit after the confirmation", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    vi.mocked(encountersApi.complete).mockResolvedValue({ id: 'e-d', status: 'completed' } as encountersApi.EncounterDetail);
    renderTable([waitingCard('d', 'in_progress', { ticket: 5 })], { user: doctorUser, readOnly: true, onChanged });
    await user.click(screen.getByRole('button', { name: 'Close visit' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Close visit' }));
    await waitFor(() => expect(encountersApi.complete).toHaveBeenCalledWith('e-d'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('another day offers the desk no check-in, call or payment', () => {
    renderTable(four(), { readOnly: true });
    expect(screen.queryByRole('button', { name: 'Call patient' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Take payment' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Open patient' })).toHaveLength(4);
  });

  it('Fee taken by names the first recorder with +n and lists every payment; absent without payment rights', async () => {
    const user = userEvent.setup();
    const fee = [
      { id: 'pay1', kind: 'payment', amount: '100.00', payment_method: 'cash', paid_at: '2026-10-24T07:00:00.000Z', received_by: { id: 'u3', name: 'Rana Reception', name_ar: null, employee_number: 'R-07' } },
      { id: 'pay2', kind: 'payment', amount: '50.00', payment_method: 'card', paid_at: '2026-10-24T07:05:00.000Z', received_by: { id: 'u4', name: 'Adel Accounts', name_ar: null, employee_number: 'A-02' } },
      { id: 'pay3', kind: 'refund', amount: '20.00', payment_method: 'cash', paid_at: '2026-10-24T07:10:00.000Z', received_by: { id: 'u4', name: 'Adel Accounts', name_ar: null, employee_number: 'A-02' } },
    ] as appointmentsApi.FeePayment[];
    const { unmount } = renderTable([waitingCard('w', 'checked_in', { ticket: 4, fee_payments: fee })]);
    expect(screen.getByRole('columnheader', { name: 'Fee taken by' })).toBeInTheDocument();
    const row = within(rows()[0]);
    // Checked in by and Fee taken by: the same person here.
    expect(row.getAllByText('Rana Reception · R-07')).toHaveLength(2);
    await user.click(row.getByRole('button', { name: '+2' }));
    const details = await screen.findByRole('dialog', { name: 'Payments of the consultation fee' });
    expect(details).toHaveTextContent('100.00');
    expect(details).toHaveTextContent('Adel Accounts · A-02');
    expect(details).toHaveTextContent('Refund');
    unmount();

    renderTable([waitingCard('w', 'checked_in', { ticket: 4, fee_payments: null })]);
    expect(screen.queryByRole('columnheader', { name: 'Fee taken by' })).toBeNull();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    renderTable(four());
    expect(screen.getByRole('columnheader', { name: 'التذكرة' })).toBeInTheDocument();
    expect(screen.getAllByText('مريض c')[0]).toBeInTheDocument();
  });
});
