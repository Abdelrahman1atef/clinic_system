import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BookAppointmentDialog, type BookingInitial } from '../../../components/appointments/BookAppointmentDialog';
import * as appointmentsApi from '../../../api/appointments';
import * as patientsApi from '../../../api/patients';
import type * as providersApi from '../../../api/providers';
import { renderPage } from '../../render';
import { makeApiError } from '../../mocks/api';
import { switchLanguage } from '../../setup';
import { addDays, localToday } from '../../../utils/date';

vi.mock('../../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/appointments')>();
  return { ...actual, slots: vi.fn(), nextAvailable: vi.fn(), book: vi.fn(), visitCategory: vi.fn() };
});
vi.mock('../../../api/patients');

const drA: providersApi.Provider = { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, email: 'd@c.com', specialty: null, branch_id: 'br1' };
const drB: providersApi.Provider = { ...drA, id: 'u3', first_name: 'Omar', last_name: 'Ortho' };

/** A returning patient by the old guess (a completed visit on file) — the rule alone decides now. */
const patient = { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active', last_visit_date: '2026-09-01T00:00:00.000Z' } as patientsApi.Patient;

const followUp = (over: Partial<appointmentsApi.VisitCategoryInfo> = {}): appointmentsApi.VisitCategoryInfo => ({
  category: 'follow_up', anchor: { encounter_id: 'e1', date: '2026-10-03' }, follow_ups_since: 1, last_follow_up_date: null, window_days: 14, ...over,
});
const newConsultation: appointmentsApi.VisitCategoryInfo = { category: 'new_consultation', anchor: null, follow_ups_since: 0, last_follow_up_date: null, window_days: 14 };

const day = addDays(localToday(), 6);

const renderDialog = (initial: BookingInitial = {}) =>
  renderPage(
    <BookAppointmentDialog open onClose={vi.fn()} onBooked={vi.fn()} providers={[drA, drB]} rooms={[]} initial={{ patient, provider_id: 'u2', date: day, ...initial }} />,
    { route: '/appointments', path: '/appointments' }
  );

/** The type control, found by its name so the Arabic case finds it too. */
const typeSelect = () => screen.getByRole('dialog').querySelector('select[name="type"]') as HTMLSelectElement;

/**
 * 021 US20 (FR-126; MVP v1.16 §8 rule 20, §9 rule 23; ui §11 *Booking dialog*): the booking's type is pre-filled from
 * the visit-category rule for the chosen patient, provider and date, with a hint — unless the caller or the user chose
 * a type. It replaces the old "returning patient" guess.
 */
describe('<BookAppointmentDialog> — type from the visit category', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(appointmentsApi.slots).mockReset().mockResolvedValue({ date: day, provider_id: 'u2', duration: 30, step: 30, holiday: false, slots: [{ start_time: '11:00', end_time: '11:30' }] });
    vi.mocked(appointmentsApi.visitCategory).mockReset().mockResolvedValue(followUp());
    vi.mocked(patientsApi.appointments).mockReset();
  });

  it('pre-fills Follow-up from the rule with how many follow-ups since which consultation', async () => {
    renderDialog();
    await waitFor(() => expect(typeSelect()).toHaveValue('follow_up'));
    expect(appointmentsApi.visitCategory).toHaveBeenCalledWith({ patient_id: 'p1', provider_id: 'u2', date: day });
    expect(typeSelect()).toHaveAccessibleDescription('Follow-up — 2nd since 3 Oct');
  });

  it('pre-fills New for a new consultation — the returning-patient guess is gone', async () => {
    vi.mocked(appointmentsApi.visitCategory).mockResolvedValue(newConsultation);
    renderDialog();
    await waitFor(() => expect(typeSelect()).toHaveAccessibleDescription('New consultation — no open consultation with this doctor in the last 14 days'));
    expect(typeSelect()).toHaveValue('new');
    expect(patientsApi.appointments).not.toHaveBeenCalled();
  });

  it('asks again when the provider or the date changes', async () => {
    renderDialog();
    await waitFor(() => expect(typeSelect()).toHaveValue('follow_up'));

    vi.mocked(appointmentsApi.visitCategory).mockResolvedValue(newConsultation);
    await userEvent.selectOptions(within(screen.getByRole('dialog')).getByLabelText(/^Provider/), 'u3');
    await waitFor(() => expect(appointmentsApi.visitCategory).toHaveBeenLastCalledWith({ patient_id: 'p1', provider_id: 'u3', date: day }));
    await waitFor(() => expect(typeSelect()).toHaveValue('new'));

    vi.mocked(appointmentsApi.visitCategory).mockResolvedValue(followUp({ follow_ups_since: 0 }));
    const later = addDays(day, 2);
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText(/^Date/), { target: { value: later } });
    await waitFor(() => expect(appointmentsApi.visitCategory).toHaveBeenLastCalledWith({ patient_id: 'p1', provider_id: 'u3', date: later }));
    await waitFor(() => expect(typeSelect()).toHaveValue('follow_up'));
    expect(typeSelect()).toHaveAccessibleDescription('Follow-up — 1st since 3 Oct');
  });

  it("keeps the user's choice when the rule is asked again", async () => {
    renderDialog();
    await waitFor(() => expect(typeSelect()).toHaveValue('follow_up'));
    await userEvent.selectOptions(typeSelect(), 'emergency');

    vi.mocked(appointmentsApi.visitCategory).mockResolvedValue(newConsultation);
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText(/^Date/), { target: { value: addDays(day, 1) } });
    await waitFor(() => expect(typeSelect()).toHaveAccessibleDescription(/^New consultation/));
    expect(typeSelect()).toHaveValue('emergency');
  });

  // Smoke walk 1 D2: a type the caller preset (Rebook, Book follow-up) is not the user's choice — the type agrees with
  // the hint (and later with the pre-visit panel).
  it('lets the rule replace a preset type (Book follow-up, Rebook) — the type agrees with the hint', async () => {
    vi.mocked(appointmentsApi.visitCategory).mockResolvedValue(newConsultation);
    renderDialog({ type: 'follow_up' });
    await waitFor(() => expect(typeSelect()).toHaveAccessibleDescription(/^New consultation/));
    await waitFor(() => expect(typeSelect()).toHaveValue('new'));
  });

  it('follows the rule when the date of a preset booking changes (Book follow-up, then +15 days)', async () => {
    renderDialog({ type: 'follow_up' });
    await waitFor(() => expect(typeSelect()).toHaveAccessibleDescription(/^Follow-up/));
    expect(typeSelect()).toHaveValue('follow_up');

    vi.mocked(appointmentsApi.visitCategory).mockResolvedValue(newConsultation);
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText(/^Date/), { target: { value: addDays(day, 15) } });
    await waitFor(() => expect(typeSelect()).toHaveAccessibleDescription(/^New consultation/));
    await waitFor(() => expect(typeSelect()).toHaveValue('new'));
  });

  it("keeps the user's choice made over a preset type", async () => {
    vi.mocked(appointmentsApi.visitCategory).mockResolvedValue(newConsultation);
    renderDialog({ type: 'follow_up' });
    await waitFor(() => expect(typeSelect()).toHaveValue('new'));
    await userEvent.selectOptions(typeSelect(), 'follow_up');
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText(/^Date/), { target: { value: addDays(day, 1) } });
    await waitFor(() => expect(appointmentsApi.visitCategory).toHaveBeenLastCalledWith({ patient_id: 'p1', provider_id: 'u2', date: addDays(day, 1) }));
    expect(typeSelect()).toHaveValue('follow_up');
  });

  it('keeps a preset Emergency (rebooking an emergency) — the rule only chooses between New and Follow-up (FR-123)', async () => {
    vi.mocked(appointmentsApi.visitCategory).mockResolvedValue(newConsultation);
    renderDialog({ type: 'emergency' });
    await waitFor(() => expect(typeSelect()).toHaveAccessibleDescription(/^New consultation/));
    expect(typeSelect()).toHaveValue('emergency');
  });

  it('keeps New without a hint when the rule cannot be read (e.g. a doctor booking for a colleague)', async () => {
    vi.mocked(appointmentsApi.visitCategory).mockRejectedValue(makeApiError(404, 'Provider not found'));
    renderDialog();
    await waitFor(() => expect(appointmentsApi.visitCategory).toHaveBeenCalled());
    expect(typeSelect()).toHaveValue('new');
    expect(typeSelect()).not.toHaveAccessibleDescription(/consultation|Follow-up/);
    expect(screen.queryByText(/Provider not found/)).toBeNull();
  });

  it('asks nothing until a patient is chosen', async () => {
    renderDialog({ patient: undefined });
    await screen.findByRole('dialog');
    expect(appointmentsApi.visitCategory).not.toHaveBeenCalled();
    expect(typeSelect()).toHaveValue('new');
  });

  it('words the hint in Arabic', async () => {
    await switchLanguage('ar');
    renderDialog();
    await waitFor(() => expect(typeSelect()).toHaveValue('follow_up'));
    await waitFor(() => expect(typeSelect()).toHaveAccessibleDescription(/متابعة/));
    await switchLanguage('en');
  });
});
