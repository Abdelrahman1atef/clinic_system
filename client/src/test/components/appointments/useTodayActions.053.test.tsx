import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TodayCard } from '../../../components/appointments/TodayCard';
import type * as appointmentsApi from '../../../api/appointments';
import { prescriptionsApi } from '../../../api/prescriptions';
import { printPrescription } from '../../../components/prescriptions/print';
import { renderPage } from '../../render';
import { adminUser, receptionistUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';
import { localToday } from '../../../utils/date';
import { issued, letterhead } from '../prescriptions/fixtures';

vi.mock('../../../api/invoices');
vi.mock('../../../api/prescriptions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/prescriptions')>();
  return { ...actual, prescriptionsApi: { ...actual.prescriptionsApi, get: vi.fn(), sendPreview: vi.fn(), send: vi.fn() } };
});
vi.mock('../../../components/prescriptions/print', () => ({
  printPrescription: vi.fn(async () => undefined),
  prescriptionPdf: vi.fn(async () => new Blob()),
  prescriptionFileName: () => 'prescription.pdf',
}));

type Card = appointmentsApi.TodayCard;

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

/** A visit the doctor has just completed, with its issued prescription. */
const done = (over: Partial<Card> = {}): Card => ({
  appointment: { id: 'a1', appointment_number: 'APT-a1', status: 'completed', start_time: '09:00', end_time: '09:30', type: 'new', check_in_time: minutesAgo(60) },
  patient: { id: 'p1', name: 'Sara Ali', name_ar: null, patient_number: 'P-1', alert_flags: { allergies: false, chronic: false, medications: false, no_show: false } },
  provider: { id: 'u2', name: 'Dina Doctor', name_ar: null },
  room: null,
  encounter: { id: 'e1', status: 'completed', start_time: minutesAgo(50), follow_up_needed: false, follow_up_date: null },
  has_intake: false,
  prescriptions_ready: [{ id: 'rx2', number: 'RX-2026-00001' }],
  ...over,
});

const grant = (user: typeof adminUser, ...pairs: string[]) => ({
  ...user,
  permissions: [...user.permissions, ...pairs],
  scopes: { ...user.scopes, ...Object.fromEntries(pairs.map((p) => [p, 'all'])) },
});
/** MVP v1.51 §20: the Receptionist's Prescriptions Print (today's issued ones of her branches) and Messages Send. */
const desk = grant(receptionistUser as typeof adminUser, 'prescriptions:print', 'messages:send');

const renderCard = (c: Card, user: typeof adminUser) =>
  renderPage(<TodayCard card={c} boardDate={localToday()} now={Date.now()} onChanged={vi.fn()} />, { route: '/today', path: '/today', user });

const article = () => within(screen.getByRole('article'));

/** 053 phase 1b (MVP v1.51 §28 RX16–RX17, SC-006): *Prescription ready* on the Today board — print or send it from the desk. */
describe('useTodayActions — the prescription ready at the desk (053 phase 1b)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(prescriptionsApi.get).mockResolvedValue({ ...issued(), letterhead });
    vi.mocked(prescriptionsApi.sendPreview).mockRejectedValue(new Error('not needed'));
  });

  it('shows Prescription ready and prints it in one click', async () => {
    renderCard(done(), desk);
    expect(article().getByTestId('prescription-ready')).toHaveTextContent('Prescription ready');
    await userEvent.click(article().getByRole('button', { name: 'Print prescription' }));
    await waitFor(() => expect(printPrescription).toHaveBeenCalledWith(expect.objectContaining({ id: 'rx2' }), letterhead));
    expect(prescriptionsApi.get).toHaveBeenCalledWith('rx2');
  });

  it('prints every issued prescription of the visit and counts them on the chip', async () => {
    renderCard(done({ prescriptions_ready: [{ id: 'rx2', number: 'RX-2026-00001' }, { id: 'rx3', number: 'RX-2026-00002' }] }), desk);
    expect(article().getByTestId('prescription-ready')).toHaveTextContent('2 prescriptions ready');
    await userEvent.click(article().getByRole('button', { name: 'Print prescription' }));
    await waitFor(() => expect(printPrescription).toHaveBeenCalledTimes(2));
    expect(vi.mocked(prescriptionsApi.get).mock.calls.map(([id]) => id)).toEqual(['rx2', 'rx3']);
  });

  it('opens Send on the latest prescription (Messages Send)', async () => {
    renderCard(done({ prescriptions_ready: [{ id: 'rx2', number: 'RX-2026-00001' }, { id: 'rx3', number: 'RX-2026-00002' }] }), desk);
    await userEvent.click(article().getByRole('button', { name: 'Send prescription' }));
    expect(await screen.findByRole('dialog', { name: 'Send prescription RX-2026-00002' })).toBeInTheDocument();
    await waitFor(() => expect(prescriptionsApi.sendPreview).toHaveBeenCalledWith('rx3', 'whatsapp'));
  });

  it('offers no Send without Messages Send, and nothing without Prescriptions Print or a ready prescription', () => {
    const { unmount } = renderCard(done(), grant(receptionistUser as typeof adminUser, 'prescriptions:print'));
    expect(article().getByRole('button', { name: 'Print prescription' })).toBeInTheDocument();
    expect(article().queryByRole('button', { name: 'Send prescription' })).toBeNull();
    unmount();

    const second = renderCard(done(), receptionistUser as typeof adminUser);
    expect(article().queryByTestId('prescription-ready')).toBeNull();
    expect(article().queryByRole('button', { name: 'Print prescription' })).toBeNull();
    second.unmount();

    renderCard(done({ prescriptions_ready: null }), desk);
    expect(article().queryByTestId('prescription-ready')).toBeNull();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    renderCard(done(), desk);
    expect(article().getByTestId('prescription-ready')).toHaveTextContent('الوصفة جاهزة');
    expect(article().getByRole('button', { name: 'طباعة الوصفة' })).toBeInTheDocument();
  });
});
