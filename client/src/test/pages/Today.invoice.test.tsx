import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import Today from '../../pages/Today';
import * as appointmentsApi from '../../api/appointments';
import * as invoicesApi from '../../api/invoices';
import { renderPage } from '../render';
import { adminUser, receptionistUser } from '../mocks/api';
import { switchLanguage } from '../setup';
import { localToday } from '../../utils/date';

vi.mock('../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/appointments')>();
  return { ...actual, today: vi.fn(), get: vi.fn() };
});
vi.mock('../../api/invoices');

type Card = appointmentsApi.TodayCard;

const done = (id: string, invoice: Card['invoice']): Card => ({
  appointment: { id, appointment_number: `APT-${id}`, status: 'completed', start_time: '09:00', end_time: '09:30', type: 'new', check_in_time: null },
  patient: { id: `p-${id}`, name: `Patient ${id}`, name_ar: null, patient_number: `P-${id}`, alert_flags: { allergies: false, chronic: false, medications: false, no_show: false } },
  provider: { id: 'u2', name: 'Dina Doctor', name_ar: null },
  room: null,
  encounter: { id: `e-${id}`, status: 'completed', start_time: new Date().toISOString(), follow_up_needed: false, follow_up_date: null },
  has_intake: false,
  ...(invoice === undefined ? {} : { invoice }),
});

const board = (cards: Card[]): appointmentsApi.TodayData => ({ date: localToday(), branch_id: 'br1', holiday: null, providers: [{ id: 'u2', name: 'Dina Doctor', name_ar: null }], cards });

const accounts = { ...adminUser, permissions: [...adminUser.permissions, 'invoices:read', 'invoices:create'], scopes: { ...adminUser.scopes, 'invoices:read': 'all', 'invoices:create': 'all' } };
const desk = { ...receptionistUser, permissions: [...receptionistUser.permissions, 'invoices:read'], scopes: { ...receptionistUser.scopes, 'invoices:read': 'all' } };

const Where = () => {
  const location = useLocation();
  return <p>target {location.pathname}</p>;
};

const renderToday = (user: typeof adminUser) =>
  renderPage(<Today />, { route: '/today', path: '/today', user, extraRoutes: <Route path="/billing/invoices/:id" element={<Where />} /> });

const cardOf = async (patient: string) => within((await screen.findByRole('article', { name: new RegExp(patient) })) as HTMLElement);

/** 022 US2 (contracts/ui.md *Today board*): the invoice chip and *Open / Create invoice* on completed cards. */
describe('<TodayCard> — 022 invoice chip and actions', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(appointmentsApi.today).mockReset();
    vi.mocked(invoicesApi.forEncounter).mockReset();
  });

  it('shows the status chip and Open invoice on a completed card that has an invoice', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([done('a1', { id: 'inv1', status: 'issued', patient_balance: '115.00' })]));
    renderToday(accounts);
    const card = await cardOf('Patient a1');
    expect(card.getByText('Invoice: Issued')).toBeInTheDocument();
    expect(card.queryByRole('button', { name: 'Create invoice' })).toBeNull();
    await user.click(card.getByRole('button', { name: 'Open invoice' }));
    expect(await screen.findByText('target /billing/invoices/inv1')).toBeInTheDocument();
  });

  it('offers Create invoice when the card has none (null); it makes or finds the invoice and opens it', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([done('a2', null)]));
    vi.mocked(invoicesApi.forEncounter).mockResolvedValue({ id: 'inv7' } as never);
    renderToday(accounts);
    const card = await cardOf('Patient a2');
    expect(card.queryByText(/^Invoice:/)).toBeNull();
    await user.click(card.getByRole('button', { name: 'Create invoice' }));
    await waitFor(() => expect(invoicesApi.forEncounter).toHaveBeenCalledWith('e-a2'));
    expect(await screen.findByText('target /billing/invoices/inv7')).toBeInTheDocument();
  });

  it('a reader who cannot create sees Open invoice but never Create invoice', async () => {
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([done('a3', { id: 'inv3', status: 'paid', patient_balance: '0.00' }), done('a4', null)]));
    renderToday(desk);
    expect((await cardOf('Patient a3')).getByRole('button', { name: 'Open invoice' })).toBeInTheDocument();
    expect((await cardOf('Patient a4')).queryByRole('button', { name: /invoice/i })).toBeNull();
  });

  it('shows nothing about invoices without Invoices Read', async () => {
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([done('a5', null)]));
    renderToday(adminUser);
    expect((await cardOf('Patient a5')).queryByRole('button', { name: /invoice/i })).toBeNull();
  });

  it('shows nothing on a board from before billing (the field is absent)', async () => {
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([done('a6', undefined)]));
    renderToday(accounts);
    expect((await cardOf('Patient a6')).queryByRole('button', { name: /invoice/i })).toBeNull();
  });
});
