import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import { TodayCard } from '../../../components/appointments/TodayCard';
import type * as appointmentsApi from '../../../api/appointments';
import { renderPage } from '../../render';
import { adminUser, doctorUser, receptionistUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';
import { localToday } from '../../../utils/date';

vi.mock('../../../api/invoices');

type Card = appointmentsApi.TodayCard;

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

/** A patient in the chair: the appointment and its visit are in progress. */
const inChair = (over: Partial<Card> = {}): Card => ({
  appointment: { id: 'a1', appointment_number: 'APT-a1', status: 'in_progress', start_time: '09:00', end_time: '09:30', type: 'new', check_in_time: minutesAgo(30) },
  patient: { id: 'p1', name: 'Sara Ali', name_ar: null, patient_number: 'P-1', alert_flags: { allergies: false, chronic: false, medications: false, no_show: false } },
  provider: { id: 'u2', name: 'Dina Doctor', name_ar: null },
  room: null,
  encounter: { id: 'e1', status: 'in_progress', start_time: minutesAgo(20), follow_up_needed: false, follow_up_date: null },
  has_intake: false,
  ...over,
});

const Where = () => {
  const location = useLocation();
  return <p>target {location.pathname}</p>;
};

const desk = {
  ...receptionistUser,
  permissions: [...receptionistUser.permissions, 'invoices:read', 'invoices:create', 'payments:create', 'payments:read'],
  scopes: { ...receptionistUser.scopes, 'invoices:read': 'all', 'invoices:create': 'all', 'payments:create': 'all', 'payments:read': 'own' },
};
const doctorReader = { ...doctorUser, permissions: [...doctorUser.permissions, 'invoices:read'], scopes: { ...doctorUser.scopes, 'invoices:read': 'summary' } };

const renderCard = (c: Card, user: typeof adminUser) =>
  renderPage(<TodayCard card={c} boardDate={localToday()} now={Date.now()} onChanged={vi.fn()} />, {
    route: '/today',
    path: '/today',
    user,
    extraRoutes: <Route path="/billing/invoices/:id" element={<Where />} />,
  });

const article = () => within(screen.getByRole('article'));

/**
 * 052 (MVP v1.50 §8 rules 21, 27; §12 rule 38): an In-progress card whose doctor sent the visit's bill shows *Bill sent* with its
 * state, *Open invoice* and *Take payment* (a draft is reviewed and issued in the payment dialog) — the desk collects while the
 * visit stays open; the consultation paid at check-in (`source: check_in`) is not a sent bill.
 */
describe('useTodayActions — the sent bill of an open visit (052)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('a sent draft: Bill sent — Draft, Open invoice and Take payment for the desk', async () => {
    renderCard(inChair({ invoice: { id: 'inv5', status: 'draft', patient_balance: '172.50', source: 'visit' } }), desk as typeof adminUser);
    expect(article().getByText('Bill sent — Draft')).toBeInTheDocument();
    expect(article().getByRole('button', { name: 'Take payment' })).toBeInTheDocument();
    await userEvent.click(article().getByRole('button', { name: 'Open invoice' }));
    expect(await screen.findByText('target /billing/invoices/inv5')).toBeInTheDocument();
  });

  it('an issued sent bill still owed: Record payment; paid: the chip only', () => {
    const { unmount } = renderCard(inChair({ invoice: { id: 'inv5', status: 'issued', patient_balance: '172.50', source: 'visit' } }), desk as typeof adminUser);
    expect(article().getByText('Bill sent — Issued')).toBeInTheDocument();
    expect(article().getByRole('button', { name: 'Record payment' })).toBeInTheDocument();
    unmount();
    renderCard(inChair({ invoice: { id: 'inv5', status: 'paid', patient_balance: '0.00', source: 'visit' } }), desk as typeof adminUser);
    expect(article().getByText('Bill sent — Paid')).toBeInTheDocument();
    expect(article().queryByRole('button', { name: /payment/i })).toBeNull();
  });

  it('the consultation paid at check-in is not a sent bill: no Bill sent chip on an open visit', () => {
    renderCard(inChair({ invoice: { id: 'chk', status: 'paid', patient_balance: '0.00', source: 'check_in' } }), desk as typeof adminUser);
    expect(article().queryByText(/Bill sent/)).toBeNull();
  });

  it('the doctor sees the chip and Open invoice, never Take payment', () => {
    renderCard(inChair({ invoice: { id: 'inv5', status: 'draft', patient_balance: '172.50', source: 'visit' } }), doctorReader as typeof adminUser);
    expect(article().getByText('Bill sent — Draft')).toBeInTheDocument();
    expect(article().queryByRole('button', { name: 'Take payment' })).toBeNull();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    renderCard(inChair({ invoice: { id: 'inv5', status: 'draft', patient_balance: '172.50', source: 'visit' } }), desk as typeof adminUser);
    expect(article().getByText('أُرسلت الفاتورة — مسودة')).toBeInTheDocument();
  });
});
