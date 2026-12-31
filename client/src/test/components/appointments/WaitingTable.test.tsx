import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import WaitingTable from '../../../components/appointments/WaitingTable';
import { BILLING_ACTIVITY_EVENT } from '../../../components/appointments/clinicActivity';
import * as appointmentsApi from '../../../api/appointments';
import * as encountersApi from '../../../api/encounters';
import * as invoicesApi from '../../../api/invoices';
import * as paymentsApi from '../../../api/payments';
import { recordReportEvent } from '../../../api/report-events';
import { printPdf } from '../../../components/billing/reportHeaders';
import { buildInvoicePdfBlob } from '../../../components/billing/invoicePdf';
import { buildPaymentTicketBlob, buildVisitTicketBlob } from '../../../components/billing/ticketPdf';
import { renderPage } from '../../render';
import { doctorUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';
import { localToday } from '../../../utils/date';
import { deskUser, waitingCard } from './waitingFixtures';

vi.mock('../../../api/appointments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/appointments')>()), call: vi.fn(), checkIn: vi.fn() }));
vi.mock('../../../api/invoices');
vi.mock('../../../api/payments');
vi.mock('../../../api/report-events', () => ({ recordReportEvent: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../../components/billing/reportHeaders', () => ({
  printPdf: vi.fn(async (build: () => Promise<Blob>) => { await build(); }),
}));
vi.mock('../../../components/billing/ticketPdf', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../components/billing/ticketPdf')>()),
  buildPaymentTicketBlob: vi.fn(),
  buildVisitTicketBlob: vi.fn(),
}));
vi.mock('../../../components/billing/invoicePdf', () => ({ buildInvoicePdfBlob: vi.fn() }));
vi.mock('../../../api/encounters', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/encounters')>()), complete: vi.fn() }));

const today = localToday();
const rows = () => screen.getAllByRole('row').slice(1);
const renderTable = (cards: appointmentsApi.TodayCard[], o: { user?: typeof deskUser | typeof doctorUser; readOnly?: boolean; onChanged?: () => void } = {}) =>
  renderPage(<WaitingTable cards={cards} boardDate={today} now={Date.now()} readOnly={o.readOnly} onChanged={o.onChanged ?? vi.fn()} />, { user: o.user ?? deskUser });

/** 041 (MVP v1.40 §8 rule 27; spec US2, US3, US4): the waiting room as one table ordered by ticket. */
describe('<WaitingTable>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(appointmentsApi.call).mockReset();
  });

  const four = () => [
    waitingCard('c', 'checked_in', { ticket: 3 }),
    waitingCard('a', 'awaiting_payment', { ticket: 1 }),
    waitingCard('d', 'in_progress', { ticket: null }),
    waitingCard('b', 'completed', { ticket: 2 }),
  ];

  it('orders the open arrivals by ticket and shows visit time and doctor without duplicate columns', () => {
    renderTable(four());
    const headers = screen.getAllByRole('columnheader').map((header) => header.textContent);
    // 2026-12-31: seven columns. The file number, the visit badges and the file type sit inside the cell they belong to, and
    // the two desk names share one column, so the row fits the screen instead of running off it behind a scrollbar.
    expect(headers).toEqual(['Ticket', 'Actions', 'Patient', 'Visit date and time', 'Doctor / room', 'Payment', 'Desk']);
    expect(rows().map((r) => within(r).getAllByRole('cell')[0].firstElementChild?.textContent)).toEqual(['1', '3', '—']);
    const waiting = rows()[1];
    // FR-025: the file number rides with the patient and, for narrow screens, a copy sits under the ticket (CSS shows one).
    expect(within(waiting).getAllByText('P-c')).toHaveLength(2);
    expect(within(waiting).getAllByText('Patient c')).toHaveLength(2);
    const ticketCell = within(waiting).getAllByRole('cell')[0];
    expect(within(ticketCell).getByText('Patient c')).toHaveClass('sm:hidden');
    expect(within(waiting).getByText(/Dina Doctor/)).toBeInTheDocument();
    expect(within(waiting).getByText(/Room 1/)).toBeInTheDocument();
    expect(within(waiting).getByText('New visit')).toBeInTheDocument();
    // The whole rendered value, not a substring: `/12 min/` matched whether the label was there or not.
    expect(within(waiting).getByText('Waiting 12 min')).toBeInTheDocument();
    expect(within(waiting).getByText('R-07')).toBeInTheDocument();
    expect(within(waiting).queryByText(/Rana Reception/)).toBeNull();
  });

  it('shows a single visit label to providers and keeps emergency priority visible', () => {
    const card = waitingCard('w', 'checked_in', { visit_category: 'treatment_session' });
    renderTable([{ ...card, appointment: { ...card.appointment, type: 'emergency' } }], { user: doctorUser });
    const row = within(rows()[0]);
    expect(row.getByText('Follow-up')).toBeInTheDocument();
    expect(row.getByText('Emergency')).toBeInTheDocument();
    expect(row.queryByText('Treatment session')).toBeNull();
  });

  it.each([
    ['en', 'Historical coverage is based on the clinic date.'],
    ['ar', 'تستند التغطية السابقة إلى التاريخ المحلي للعيادة.'],
  ] as const)('explains clinic day precision on a past board in %s', async (language, notice) => {
    await switchLanguage(language);
    const card = { ...waitingCard('a', 'checked_in'), coverage: null };
    renderPage(
      <WaitingTable cards={[card]} boardDate="2026-11-28" clinicToday="2026-11-30" now={Date.now()} readOnly onChanged={vi.fn()} />,
      { user: deskUser },
    );
    expect(screen.getByText((value) => value.startsWith(notice))).toBeInTheDocument();
  });

  it('shows the booked time before opening a visit and distinguishes an unopened visit', () => {
    renderTable([waitingCard('a', 'checked_in')]);
    const row = rows()[0];
    expect(within(row).getAllByRole('cell')[3]).toHaveTextContent(/0?9:00/);
    expect(within(row).queryByText('Invalid Date')).toBeNull();
  });
  it('filters by status with counts', async () => {
    const user = userEvent.setup();
    renderTable(four());
    await user.click(screen.getByRole('radio', { name: /^Waiting/ }));
    expect(rows()).toHaveLength(3);
    const waiting = screen.getByRole('radio', { name: /^Waiting/, checked: true });
    expect(within(waiting).getByText('3')).not.toHaveClass('text-text-secondary');
    await user.click(screen.getByRole('radio', { name: /^All/ }));
    expect(rows()).toHaveLength(4);
  });

  it('offers the actions the status and the user allow, each with a name; the rest under More', async () => {
    const user = userEvent.setup();
    renderTable(four());
    const waiting = within(rows()[1]);
    expect(waiting.getByRole('button', { name: 'Call patient' })).toBeInTheDocument();
    expect(waiting.getByRole('button', { name: 'Open patient' })).toBeInTheDocument();
    expect(within(rows()[0]).getByRole('button', { name: 'Take payment' })).toBeInTheDocument();
    expect(within(rows()[0]).queryByRole('button', { name: 'Call patient' })).toBeNull();
    // The row's remaining actions sit under the *Actions* menu beside its icons (2026-12-31).
    await user.click(waiting.getByRole('button', { name: 'Actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Record intake' })).toBeInTheDocument();
  });

  it('a doctor starts the visit of their own waiting patient from the row', () => {
    renderTable([waitingCard('w', 'checked_in', { ticket: 4 })], { user: { ...doctorUser, permissions: [...doctorUser.permissions, 'appointments:update'], scopes: { ...doctorUser.scopes, 'appointments:update': 'own' } } });
    expect(screen.getByRole('button', { name: 'Open visit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Call patient' })).toBeInTheDocument();
  });

  it("gives the doctor the standard filters and can open a completed visit", async () => {
    const user = userEvent.setup();
    renderTable(four(), { user: doctorUser });
    expect(screen.getByRole('radio', { name: /^Waiting/, checked: true })).toBeInTheDocument();
    expect(rows()).toHaveLength(3);
    await user.click(screen.getByRole('radio', { name: /^Closed visits/ }));
    expect(rows()).toHaveLength(1);
    expect(within(rows()[0]).getByRole('button', { name: 'Open visit' })).toBeInTheDocument();
    expect(within(rows()[0]).queryByRole('button', { name: 'Take payment' })).toBeNull();
  });

  it('flags both open arrivals of the same patient in the shared table', () => {
    const [first, second] = four();
    renderTable([first, { ...second, patient: first.patient }], { user: doctorUser });
    expect(screen.getAllByText('Checked in twice')).toHaveLength(2);
  });

  it('reception gets the same three filters and starts on Waiting', () => {
    renderTable(four());
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(screen.getByRole('radio', { name: /^Waiting/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: /^Closed visits/ })).toBeInTheDocument();
    expect(rows()).toHaveLength(3);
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

  it('prints from a closed row and lets the reader choose among their own paid-invoice receipts', async () => {
    const user = userEvent.setup();
    const reader = { ...deskUser, scopes: { ...deskUser.scopes, 'payments:read': 'own' } };
    vi.mocked(invoicesApi.list).mockResolvedValue({ items: [{ id: 'inv-visit' } as invoicesApi.InvoiceSummary], total: 1, skip: 0, take: 100 });
    vi.mocked(paymentsApi.list).mockImplementation(async ({ invoice_id } = {}) => ({
      items: [{
        id: invoice_id, invoice_status: 'paid', payment_number: `PAY-${invoice_id}`, amount: '100.00',
      } as paymentsApi.PaymentRow],
      total: 1, skip: 0, take: 100,
    }));
    const card = waitingCard('b', 'completed', {
      checkin_invoice: { id: 'inv-desk', status: 'paid' },
      invoice: { id: 'inv-visit', status: 'paid', patient_balance: '0', source: 'visit' },
    });
    renderTable([card], { user: reader, readOnly: true });
    await user.click(screen.getByRole('radio', { name: /^Closed visits/ }));
    const row = within(rows()[0]);
    expect(row.getByRole('button', { name: 'Invoices' })).toBeInTheDocument();
    await user.click(row.getByRole('button', { name: 'Print receipts' }));
    const picker = within(await screen.findByRole('dialog', { name: 'Print receipts' }));
    expect(picker.getByRole('button', { name: /PAY-inv-desk/ })).toBeInTheDocument();
    expect(paymentsApi.list).toHaveBeenCalledWith(expect.objectContaining({ invoice_id: 'inv-desk', kind: 'payment', received_by: reader.id }));
    await user.click(picker.getByRole('button', { name: /PAY-inv-visit/ }));
    await waitFor(() => expect(buildPaymentTicketBlob).toHaveBeenCalledWith(expect.objectContaining({ paymentId: 'inv-visit', copy: true })));
    expect(recordReportEvent).toHaveBeenCalledWith({ kind: 'ticket', patient_id: 'p-b', subject_id: 'inv-visit', format: 'pdf' });
  });

  it('prints the only paid check-in receipt in one click', async () => {
    const user = userEvent.setup();
    vi.mocked(paymentsApi.list).mockResolvedValue({
      items: [{ id: 'pay-desk', invoice_id: 'inv-desk', invoice_status: 'paid', payment_number: 'PAY-1', amount: '100.00' } as paymentsApi.PaymentRow],
      total: 1, skip: 0, take: 100,
    });
    renderTable([waitingCard('w', 'checked_in', { checkin_invoice: { id: 'inv-desk', status: 'paid' } })]);
    await user.click(screen.getByRole('button', { name: 'Print receipts' }));
    await waitFor(() => expect(buildPaymentTicketBlob).toHaveBeenCalledWith(expect.objectContaining({ paymentId: 'pay-desk', copy: true })));
    expect(printPdf).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: 'Print receipts' })).toBeNull();
  });

  it('prints an available service receipt even when the check-in invoice lookup fails', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.list).mockResolvedValue({
      items: [{ id: 'inv-services' } as invoicesApi.InvoiceSummary], total: 1, skip: 0, take: 100,
    });
    vi.mocked(invoicesApi.get).mockRejectedValue(new Error('Could not read check-in invoice'));
    vi.mocked(paymentsApi.list).mockImplementation(async ({ invoice_id } = {}) => {
      const items = invoice_id === 'inv-services'
        ? [{ id: 'pay-service', invoice_id, invoice_status: 'paid' } as paymentsApi.PaymentRow]
        : [];
      return { items, total: items.length, skip: 0, take: 100 };
    });
    renderTable([waitingCard('f', 'in_progress', { checkin_invoice: { id: 'inv-desk', status: 'paid' } })]);

    await user.click(screen.getByRole('button', { name: 'Print receipts' }));
    await waitFor(() => expect(buildPaymentTicketBlob).toHaveBeenCalledWith(expect.objectContaining({ paymentId: 'pay-service' })));
    expect(buildVisitTicketBlob).not.toHaveBeenCalled();
  });

  // v1.73.3 (owner decision): the ticket comes from the arrival, not from an invoice. Every patient who takes a queue number prints
  // one, whatever he owes - so each of the four cases below ends in one visit ticket and no payment ticket.
  it('prints a visit ticket for a plain check-in that never made an invoice, with the file and queue numbers', async () => {
    const user = userEvent.setup();
    renderTable([waitingCard('a', 'checked_in', { ticket: 7, consultation_fee: '300.00' })]);
    await user.click(screen.getByRole('button', { name: 'Print visit ticket' }));
    await waitFor(() => expect(buildVisitTicketBlob).toHaveBeenCalledWith(expect.objectContaining({
      patient: expect.objectContaining({ patient_number: 'P-a' }),
      provider: expect.objectContaining({ name: 'Dina Doctor' }),
      visit: { ticketNumber: 7, room: 'Room 1', date: today },
      amount: '300.00',
      currency: 'SAR',
    })));
    expect(printPdf).toHaveBeenCalledTimes(1);
    expect(buildPaymentTicketBlob).not.toHaveBeenCalled();
    expect(recordReportEvent).toHaveBeenCalledWith({ kind: 'ticket', patient_id: 'p-a', subject_id: 'a', format: 'pdf' });
  });

  it('prints zero for an invoice a discount settled at zero, and counts it once', async () => {
    const user = userEvent.setup();
    // the card names the same check-in invoice twice: as `checkin_invoice` and as `invoice` with `source: 'check_in'`
    const settled = { id: 'inv-b', status: 'paid', patient_balance: '0.00' };
    renderTable([waitingCard('b', 'awaiting_payment', { ticket: 4, checkin_invoice: settled, invoice: { ...settled, source: 'check_in' } })]);
    await user.click(screen.getByRole('button', { name: 'Print visit ticket' }));
    await waitFor(() => expect(buildVisitTicketBlob).toHaveBeenCalledWith(expect.objectContaining({
      amount: '0.00', visit: expect.objectContaining({ ticketNumber: 4 }),
    })));
    expect(buildVisitTicketBlob).toHaveBeenCalledTimes(1);
  });

  it('prints one ticket at zero for a free follow-up', async () => {
    const user = userEvent.setup();
    renderTable([waitingCard('c', 'checked_in', {
      ticket: 3, visit_category: 'follow_up', consultation_fee: '0',
      checkin_invoice: { id: 'inv-c', status: 'paid', patient_balance: '0.00' },
    })]);
    await user.click(screen.getByRole('button', { name: 'Print visit ticket' }));
    await waitFor(() => expect(buildVisitTicketBlob).toHaveBeenCalledWith(expect.objectContaining({ amount: '0.00' })));
    expect(buildVisitTicketBlob).toHaveBeenCalledTimes(1);
    expect(printPdf).toHaveBeenCalledTimes(1);
    expect(buildPaymentTicketBlob).not.toHaveBeenCalled();
  });

  it.each([
    { mode: 'the desk collects first', status: 'awaiting_payment' as const },
    { mode: 'the patient walks in unpaid', status: 'checked_in' as const },
  ])('prints the visit ticket for a patient let in without payment ($mode)', async ({ status }) => {
    const user = userEvent.setup();
    renderTable([waitingCard('d', status, { ticket: 9, consultation_fee: '300.00' })]);
    await user.click(screen.getByRole('button', { name: 'Print visit ticket' }));
    await waitFor(() => expect(buildVisitTicketBlob).toHaveBeenCalledWith(expect.objectContaining({
      amount: '300.00', visit: expect.objectContaining({ ticketNumber: 9 }),
    })));
  });

  it('offers no visit ticket for an arrival that has no queue number (before v1.40)', () => {
    renderTable([waitingCard('s', 'checked_in', { ticket: null })]);
    expect(screen.queryByRole('button', { name: 'Print visit ticket' })).toBeNull();
  });

  // v1.73.3: the desk prints the visit ticket at the moment of arrival, so it belongs inline on the row and not behind More.
  // A desk-collects arrival already carries call, open visit, receipt and invoices; before this the ticket - the document the
  // front desk prints most often - was the one action pushed into the menu, and no test pinned that order.
  it('keeps the visit ticket inline on a desk-collects row, ahead of the receipts', async () => {
    const user = userEvent.setup();
    renderTable([waitingCard('e', 'awaiting_payment', {
      ticket: 5, consultation_fee: '300.00',
      checkin_invoice: { id: 'inv-e', status: 'paid', patient_balance: '0.00' },
    })]);
    const cell = within(rows()[0]).getAllByRole('cell')[1];
    const inline = within(cell).getAllByRole('button').map((button) => button.getAttribute('aria-label'));
    expect(inline).toContain('Print visit ticket');
    // the desk reads left to right: the ticket, then the receipts, then the invoices list
    expect(inline.indexOf('Print visit ticket')).toBeLessThan(inline.indexOf('Print receipts'));
    expect(inline.indexOf('Print receipts')).toBeLessThan(inline.indexOf('Invoices'));
    // and it is not offered a second time inside the row's More menu
    const more = within(cell).queryByRole('button', { name: 'More actions' });
    if (more) {
      await user.click(more);
      expect(screen.queryByRole('menuitem', { name: 'Print visit ticket' })).toBeNull();
    }
  });


  it('opens the check-in invoice and later service invoices for a follow-up visit and prints either document', async () => {
    const user = userEvent.setup();
    const consultation: invoicesApi.VisitConsultation = {
      visit_category: 'follow_up', fee: '0', amount: '0', state: 'pending', invoice: null, no_charge_reason: null,
    };
    const list = [
      { id: 'inv-desk', invoice_number: 'INV-DESK', status: 'paid', source: 'check_in' },
      { id: 'inv-later', invoice_number: 'INV-LATER', status: 'issued', source: 'visit' },
    ] as const;
    const billing: invoicesApi.VisitBilling = {
      encounter_status: 'completed', can_bill_insurance: false, unbilled_count: 0, bill_out_of_date: false,
      rows: {}, consultation,
      invoices: list.map((invoice) => ({
        ...invoice, bill_as: 'cash', supplementary: invoice.source === 'visit',
        patient_balance: '0', insurer_balance: '0', collected_by: null,
      })),
    };
    vi.mocked(invoicesApi.visitBilling)
      .mockResolvedValueOnce({ ...billing, invoices: billing.invoices.slice(0, 1) })
      .mockResolvedValue(billing);
    const details = { id: 'inv-later', invoice_number: 'INV-LATER' } as invoicesApi.Invoice;
    vi.mocked(invoicesApi.get).mockResolvedValue(details);
    vi.mocked(paymentsApi.list).mockResolvedValue({
      items: [{ id: 'pay-desk', kind: 'payment' } as paymentsApi.PaymentRow], total: 1, skip: 0, take: 1,
    });
    renderTable([waitingCard('f', 'completed', { visit_category: 'follow_up' })]);
    await user.click(screen.getByRole('radio', { name: /^Closed visits/ }));
    await user.click(screen.getByRole('button', { name: 'Invoices' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Invoices' }));
    expect(await dialog.findByRole('link', { name: 'INV-DESK' })).toBeInTheDocument();
    expect(dialog.queryByRole('link', { name: 'INV-LATER' })).toBeNull();
    await act(async () => { window.dispatchEvent(new Event(BILLING_ACTIVITY_EVENT)); });
    expect(await dialog.findByRole('link', { name: 'INV-LATER' })).toBeInTheDocument();
    expect(invoicesApi.visitBilling).toHaveBeenCalledWith('e-f');
    await user.click(dialog.getAllByRole('button', { name: 'Print ticket' })[0]);
    await waitFor(() => expect(buildPaymentTicketBlob).toHaveBeenCalledWith(expect.objectContaining({ paymentId: 'pay-desk' })));
    await user.click(dialog.getAllByRole('button', { name: 'Print invoice' })[1]);
    await waitFor(() => expect(buildInvoicePdfBlob).toHaveBeenCalledWith(details, expect.anything(), 'en', expect.any(Function), expect.any(String)));
  });

  // Clinic feedback 2026-10-30 (MVP v1.52 §8 rule 27): another day's visits keep *Open visit*, *Close visit* and *Patient file* —
  // nothing that checks in, calls, starts a visit or takes money. Owner report 2026-12-23: an arrival that never got a visit is
  // opened from that day's list too, because that list is the only screen showing it.
  it("another day keeps the visits' Open visit, Close visit and Patient file, and nothing else", async () => {
    const user = userEvent.setup();
    renderTable(four(), { user: doctorUser, readOnly: true });
    await user.click(screen.getByRole('radio', { name: /^All/ }));
    const [awaiting, done, waiting, inChair] = rows().map((r) => within(r));
    expect(inChair.getByRole('button', { name: 'Open visit' })).toBeInTheDocument();
    expect(inChair.getByRole('button', { name: 'Close visit' })).toBeInTheDocument();
    expect(done.getByRole('button', { name: 'Open visit' })).toBeInTheDocument();
    expect(done.queryByRole('button', { name: 'Close visit' })).toBeNull();
    // A patient checked in that day without a visit: the visit is opened from that day's list — the only place they still appear.
    expect(waiting.getByRole('button', { name: 'Open visit' })).toBeInTheDocument();
    for (const row of [awaiting, done, waiting, inChair]) expect(row.getByRole('button', { name: 'Open patient' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Call patient' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Take payment' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Actions' })).toBeNull();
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
    expect(screen.queryByRole('button', { name: 'Actions' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Open patient' })).toHaveLength(3);
  });

  it('Fee taken by shows the first recorder code with +n and lists every payment; absent without payment rights', async () => {
    const user = userEvent.setup();
    const fee = [
      { id: 'pay1', kind: 'payment', amount: '100.00', payment_method: 'cash', paid_at: '2026-10-24T07:00:00.000Z', received_by: { id: 'u3', name: 'Rana Reception', name_ar: null, employee_number: 'R-07' } },
      { id: 'pay2', kind: 'payment', amount: '50.00', payment_method: 'card', paid_at: '2026-10-24T07:05:00.000Z', received_by: { id: 'u4', name: 'Adel Accounts', name_ar: null, employee_number: 'A-02' } },
      { id: 'pay3', kind: 'refund', amount: '20.00', payment_method: 'cash', paid_at: '2026-10-24T07:10:00.000Z', received_by: { id: 'u4', name: 'Adel Accounts', name_ar: null, employee_number: 'A-02' } },
    ] as appointmentsApi.FeePayment[];
    const { unmount } = renderTable([waitingCard('w', 'checked_in', { ticket: 4, fee_payments: fee })]);
    const row = within(rows()[0]);
    // One desk column: who checked the patient in, and who took the fee (the same person here, so two codes).
    expect(row.getAllByText('R-07')).toHaveLength(2);
    expect(row.getByText(/Fee taken by/)).toBeInTheDocument();
    expect(row.queryByText(/Rana Reception/)).toBeNull();
    await user.click(row.getByRole('button', { name: '+2' }));
    const details = await screen.findByRole('dialog', { name: 'Payments of the consultation fee' });
    expect(details).toHaveTextContent('100.00');
    expect(details).toHaveTextContent('Adel Accounts · A-02');
    expect(details).toHaveTextContent('Refund');
    unmount();

    renderTable([waitingCard('w', 'checked_in', { ticket: 4, fee_payments: null })]);
    // No fee line at all for a reader who may not see the payments.
    expect(within(rows()[0]).queryByText(/Fee taken by/)).toBeNull();
  });

  it('the elapsed wait carries its name, and the empty case carries it too', () => {
    // Populated: the fixtures check a patient in twelve minutes ago. The whole rendered value, not a fragment - `12 min`
    // alone would still pass if the label disappeared, which is what it is here to prevent.
    const { unmount } = renderTable([waitingCard('w', 'checked_in', { ticket: 1 })]);
    expect(screen.getByText('Waiting 12 min')).toBeInTheDocument();
    unmount();
    // Seated, so there is no wait to show: the dash keeps the label instead of standing alone as if data were missing.
    renderTable([waitingCard('s', 'in_progress', { ticket: 2 })]);
    expect(screen.getByText('Waiting —')).toBeInTheDocument();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    const { unmount } = renderTable(four());
    expect(screen.getByRole('columnheader', { name: 'التذكرة' })).toBeInTheDocument();
    // The whole rendered value, label included: `12 د` on its own is what the cell said before the label was added.
    expect(within(rows()[1]).getByText('الانتظار 12 د')).toBeInTheDocument();
    expect(screen.getAllByText('مريض c')[0]).toBeInTheDocument();
    unmount();
    // And the empty case reads the same way in Arabic rather than falling back to a bare dash.
    renderTable([waitingCard('s', 'in_progress', { ticket: 4 })]);
    expect(screen.getByText('الانتظار —')).toBeInTheDocument();
  });
});
