import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import Today from '../../../pages/Today';
import { TodayCard } from '../../../components/appointments/TodayCard';
import * as appointmentsApi from '../../../api/appointments';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';
import { localToday } from '../../../utils/date';

vi.mock('../../../api/appointments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/appointments')>()),
  today: vi.fn(),
  get: vi.fn(),
  checkIn: vi.fn(),
  checkInInvoice: vi.fn(),
  call: vi.fn(),
}));
vi.mock('../../../api/invoices');
vi.mock('../../../api/organizations', () => ({ fetchLogo: vi.fn().mockRejectedValue(new Error('no logo')) }));

type Card = appointmentsApi.TodayCard;

const card = (id: string, extra: Partial<Card> = {}): Card => ({
  appointment: { id, appointment_number: `APT-${id}`, status: 'scheduled', start_time: '09:00', end_time: '09:30', type: 'new', check_in_time: null },
  patient: { id: `p-${id}`, name: `Patient ${id}`, name_ar: null, patient_number: `P-${id}`, alert_flags: { allergies: false, chronic: false, medications: false, no_show: false } },
  provider: { id: 'u2', name: 'Dina Doctor', name_ar: null },
  room: null,
  encounter: null,
  has_intake: false,
  ...extra,
});

const board = (cards: Card[]): appointmentsApi.TodayData => ({ date: localToday(), branch_id: 'br1', holiday: null, providers: [{ id: 'u2', name: 'Dina Doctor', name_ar: null }], cards });

const withGrants = (grants: string[]) => ({
  ...adminUser,
  permissions: [...adminUser.permissions, ...grants],
  scopes: { ...adminUser.scopes, ...Object.fromEntries(grants.map((g) => [g, 'all'])) },
  organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' },
});
const desk = withGrants(['invoices:read', 'invoices:create', 'payments:create']);
const manager = withGrants(['invoices:read', 'invoices:create', 'payments:create', 'billing_settings:write']);

const cardOf = async (patient: string) => within((await screen.findByRole('article', { name: new RegExp(patient) })) as HTMLElement);

/**
 * 049 (MVP v1.47 §8 rule 22, §5 SR5): a card whose doctor has no fee chosen while the clinic collects first offers no *Check in*
 * (the API would refuse it) — it says *Fee not set*, and who may set fees gets *Set the fee* on that doctor's row.
 */
describe('<TodayCard> — 049 fee not set', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(appointmentsApi.today).mockReset();
  });

  it('shows *Fee not set* instead of Check in (and Check in and pay) to the desk', async () => {
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([card('a1', { consultation_fee: null, fee_missing: true, checkin_invoice: null })]));
    renderPage(<Today />, { route: '/today', path: '/today', user: desk as typeof adminUser });
    const c = await cardOf('Patient a1');
    expect(c.getByText('Fee not set')).toBeInTheDocument();
    expect(c.queryByRole('button', { name: 'Check in' })).not.toBeInTheDocument();
    expect(c.queryByRole('button', { name: 'Check in and pay' })).not.toBeInTheDocument();
    expect(c.queryByRole('button', { name: 'Set the fee' })).not.toBeInTheDocument();
  });

  it('offers *Set the fee* to who may set fees', async () => {
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([card('a1', { consultation_fee: null, fee_missing: true, checkin_invoice: null })]));
    renderPage(<Today />, { route: '/today', path: '/today', user: manager as typeof adminUser });
    const c = await cardOf('Patient a1');
    expect(c.getByRole('button', { name: 'Set the fee' })).toBeInTheDocument();
  });

  it('checks in as before when the fee was chosen (0 is free)', async () => {
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([card('a1', { consultation_fee: '0.00', fee_missing: false, checkin_invoice: null })]));
    renderPage(<Today />, { route: '/today', path: '/today', user: desk as typeof adminUser });
    const c = await cardOf('Patient a1');
    expect(c.getByRole('button', { name: 'Check in' })).toBeInTheDocument();
    expect(c.queryByText('Fee not set')).not.toBeInTheDocument();
  });
});

describe('<TodayCard> — visit responsibility', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('shows the assigned receptionist on staff cards and hides it in the shared waiting room', () => {
    const assigned = card('responsibility', {
      responsibility: { status: 'active', receptionist: { id: 'desk-1', name: 'Rana Desk', name_ar: 'رنا' } },
    });
    const props = { card: assigned, boardDate: localToday(), now: Date.now(), onChanged: vi.fn() };
    const { unmount } = renderPage(<TodayCard {...props} />);
    expect(screen.getByText('Responsible receptionist: Rana Desk')).toBeInTheDocument();
    unmount();

    renderPage(<TodayCard {...props} waitingRoom />);
    expect(screen.queryByText('Responsible receptionist: Rana Desk')).not.toBeInTheDocument();
  });

  it('shows an explicit missing-assignment badge when no receptionist is assigned', () => {
    const unresolved = card('unassigned', {
      responsibility: { status: 'assignment_required', receptionist: null },
    });
    renderPage(<TodayCard card={unresolved} boardDate={localToday()} now={Date.now()} onChanged={vi.fn()} />);
    expect(screen.getByText('Not assigned')).toBeInTheDocument();
  });
});
