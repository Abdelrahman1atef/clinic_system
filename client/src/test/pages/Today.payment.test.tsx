import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Today from '../../pages/Today';
import * as appointmentsApi from '../../api/appointments';
import * as invoicesApi from '../../api/invoices';
import * as paymentsApi from '../../api/payments';
import { renderPage } from '../render';
import { adminUser } from '../mocks/api';
import { switchLanguage } from '../setup';
import { localToday } from '../../utils/date';

vi.mock('../../api/appointments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/appointments')>()), today: vi.fn(), get: vi.fn() }));
vi.mock('../../api/invoices');
vi.mock('../../api/payments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/payments')>()), create: vi.fn() }));
vi.mock('../../api/organizations', () => ({ fetchLogo: vi.fn().mockRejectedValue(new Error('no logo')) }));

type Card = appointmentsApi.TodayCard;

const done = (id: string, invoice: Card['invoice']): Card => ({
  appointment: { id, appointment_number: `APT-${id}`, status: 'completed', start_time: '09:00', end_time: '09:30', type: 'new', check_in_time: null },
  patient: { id: `p-${id}`, name: `Patient ${id}`, name_ar: null, patient_number: `P-${id}`, alert_flags: { allergies: false, chronic: false, medications: false, no_show: false } },
  provider: { id: 'u2', name: 'Dina Doctor', name_ar: null },
  room: null,
  encounter: { id: `e-${id}`, status: 'completed', start_time: new Date().toISOString(), follow_up_needed: false, follow_up_date: null },
  has_intake: false,
  invoice,
});

const board = (cards: Card[]): appointmentsApi.TodayData => ({ date: localToday(), branch_id: 'br1', holiday: null, providers: [{ id: 'u2', name: 'Dina Doctor', name_ar: null }], cards });

const desk = {
  ...adminUser,
  permissions: [...adminUser.permissions, 'invoices:read', 'payments:create'],
  scopes: { ...adminUser.scopes, 'invoices:read': 'all', 'payments:create': 'all' },
  organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' },
};
const readerOnly = { ...desk, permissions: [...adminUser.permissions, 'invoices:read'] };

const cardOf = async (patient: string) => within((await screen.findByRole('article', { name: new RegExp(patient) })) as HTMLElement);

const invoice = {
  id: 'inv1', invoice_number: 'INV-2026-00001', status: 'issued', patient: { id: 'p-a1', name: 'Patient a1', name_ar: null, patient_number: 'P-a1' }, encounter: null,
  patient_balance: '115.00', currency: 'SAR',
} as unknown as invoicesApi.Invoice;

/** 022 US3 (contracts/ui.md *Step counts*): Record payment on a completed Today card — two clicks with Save. */
describe('<TodayCard> — 022 Record payment', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(appointmentsApi.today).mockReset();
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(invoice);
    vi.mocked(paymentsApi.create).mockReset().mockResolvedValue({ id: 'pay1', payment_number: 'PAY-00001', amount: '115.00', payment_method: 'cash', invoice: { id: 'inv1', status: 'paid', patient_balance: '0.00' } } as never);
  });

  it('Record payment then Save takes the whole balance in cash and reloads the board on close', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([done('a1', { id: 'inv1', status: 'issued', patient_balance: '115.00' })]));
    renderPage(<Today />, { route: '/today', path: '/today', user: desk as typeof adminUser });
    const card = await cardOf('Patient a1');
    await user.click(card.getByRole('button', { name: 'Record payment' }));
    await user.click(await screen.findByRole('button', { name: 'Save payment' }));
    await waitFor(() => expect(paymentsApi.create).toHaveBeenCalledWith('inv1', expect.objectContaining({ amount: '115.00', payment_method: 'cash' }), expect.any(String)));
    const callsBefore = vi.mocked(appointmentsApi.today).mock.calls.length;
    // #536: the payment's own notice carries an icon-only Close and is portalled into the open dialog, so the last Close on the
    // page is no longer the dialog's. Close the dialog by its footer button (the only Close that carries the word), because the
    // board reloads only once the dialog has actually closed.
    const dialog = (await screen.findAllByRole('dialog')).at(-1) as HTMLElement;
    await user.click(within(dialog).getAllByRole('button', { name: 'Close' }).find((button) => button.textContent?.trim() === 'Close') as HTMLElement);
    await waitFor(() => expect(vi.mocked(appointmentsApi.today).mock.calls.length).toBeGreaterThan(callsBefore));
  });

  it('is offered only for an open invoice with a balance, and only with Payments Create', async () => {
    vi.mocked(appointmentsApi.today).mockResolvedValue(
      board([
        done('a1', { id: 'inv1', status: 'paid', patient_balance: '0.00' }),
        done('a2', { id: 'inv2', status: 'draft', patient_balance: '50.00' }),
        done('a3', { id: 'inv3', status: 'partially_paid', patient_balance: '20.00' }),
      ])
    );
    renderPage(<Today />, { route: '/today', path: '/today', user: desk as typeof adminUser });
    expect((await cardOf('Patient a1')).queryByRole('button', { name: 'Record payment' })).toBeNull();
    expect((await cardOf('Patient a2')).queryByRole('button', { name: 'Record payment' })).toBeNull();
    expect((await cardOf('Patient a3')).getByRole('button', { name: 'Record payment' })).toBeInTheDocument();
  });

  it("reception notes N18: a finished visit's draft offers Take payment to who may issue and collect — review, issue and pay in two clicks", async () => {
    const user = userEvent.setup();
    const frontDesk = { ...desk, permissions: [...desk.permissions, 'invoices:create'], scopes: { ...desk.scopes, 'invoices:create': 'all' } };
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([done('a2', { id: 'inv2', status: 'draft', patient_balance: '50.00' })]));
    vi.mocked(invoicesApi.get).mockResolvedValue({ ...invoice, id: 'inv2', invoice_number: null, status: 'draft', patient_balance: '50.00', total: '50.00', items: [], warnings: [] } as unknown as invoicesApi.Invoice);
    vi.mocked(invoicesApi.issue).mockReset().mockResolvedValue({ ...invoice, id: 'inv2', status: 'issued', invoice_number: 'INV-2026-00002', patient_balance: '50.00' } as invoicesApi.Invoice);
    renderPage(<Today />, { route: '/today', path: '/today', user: frontDesk as typeof adminUser });
    const card = await cardOf('Patient a2');
    expect(card.queryByRole('button', { name: 'Record payment' })).toBeNull();
    await user.click(card.getByRole('button', { name: 'Take payment' }));
    await user.click(await screen.findByRole('button', { name: 'Issue and save payment' }));
    await waitFor(() => expect(paymentsApi.create).toHaveBeenCalledWith('inv2', expect.objectContaining({ amount: '50.00' }), expect.any(String)));
    expect(invoicesApi.issue).toHaveBeenCalledWith('inv2');
  });

  it('without Invoices Create a draft offers no payment (it cannot be issued)', async () => {
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([done('a2', { id: 'inv2', status: 'draft', patient_balance: '50.00' })]));
    renderPage(<Today />, { route: '/today', path: '/today', user: desk as typeof adminUser });
    const card = await cardOf('Patient a2');
    expect(card.queryByRole('button', { name: 'Take payment' })).toBeNull();
    expect(card.queryByRole('button', { name: 'Record payment' })).toBeNull();
  });

  it('a reader without Payments Create never sees it', async () => {
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([done('a3', { id: 'inv3', status: 'issued', patient_balance: '20.00' })]));
    renderPage(<Today />, { route: '/today', path: '/today', user: readerOnly as typeof adminUser });
    expect((await cardOf('Patient a3')).queryByRole('button', { name: 'Record payment' })).toBeNull();
  });
});
