import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BookAppointmentDialog, type BookingInitial } from '../../../components/appointments/BookAppointmentDialog';
import * as appointmentsApi from '../../../api/appointments';
import * as patientsApi from '../../../api/patients';
import type * as providersApi from '../../../api/providers';
import * as servicesApi from '../../../api/services';
import { renderPage } from '../../render';
import { adminUser, makeApiError } from '../../mocks/api';
import { switchLanguage } from '../../setup';
import { addDays, localToday } from '../../../utils/date';

vi.mock('../../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/appointments')>();
  return { ...actual, slots: vi.fn(), nextAvailable: vi.fn(), book: vi.fn(), visitCategory: vi.fn() };
});
vi.mock('../../../api/patients');
vi.mock('../../../api/treatment-plans', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/treatment-plans')>()),
  listForPatient: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 20 })),
}));
// Audit A2-2: the dialog's Service select lists the branch's services.
vi.mock('../../../api/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/services')>();
  return { ...actual, list: vi.fn(async () => ({ items: [] })) };
});

const drA: providersApi.Provider = { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, email: 'd@c.com', specialty: null, branch_id: 'br1' };
const drB: providersApi.Provider = { ...drA, id: 'u3', first_name: 'Omar', last_name: 'Ortho' };

/** A returning patient by the old guess (a completed visit on file) — the rule alone decides now. */
const patient = { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active', last_visit_date: '2026-09-01T00:00:00.000Z' } as patientsApi.Patient;

const followUp = (over: Partial<appointmentsApi.VisitCategoryInfo> = {}): appointmentsApi.VisitCategoryInfo => ({
  category: 'follow_up', anchor: { appointment_id: 'e1', date: '2026-10-03' }, follow_ups_since: 1, last_follow_up_date: null, window_days: 14, ...over,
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
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [] });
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

const service = (over: Partial<servicesApi.Service> = {}): servicesApi.Service => ({
  id: 's1', name: 'Root canal', name_ar: 'علاج العصب', duration: 90, default_price: '800.00', status: 'active', dental_kind: null, line_kind: 'procedure', ...over,
});
const rootCanal = service();
const cleaning = service({ id: 's2', name: 'Cleaning', name_ar: null, duration: 30, default_price: '150.00' });
const antibiotic = service({ id: 's3', name: 'Amoxicillin', name_ar: null, duration: 30, default_price: '20.00', line_kind: 'medication' });

const serviceSelect = () => within(screen.getByRole('dialog')).getByRole('combobox', { name: 'Service' }) as HTMLSelectElement;
const durationSelect = () => within(screen.getByRole('dialog')).getByRole('combobox', { name: 'Duration' }) as HTMLSelectElement;
const servicesListed = () => screen.findByRole('option', { name: 'Root canal (90 minutes)' });

/**
 * Audit A2-2 (MVP §8 rule 2): the appointment's length comes from the service, else the provider's slot length. The
 * dialog offers an optional Service (which sets the length) and an optional Duration (which can override it); both
 * size the slot list, *Next available* and the booking itself — a 90-minute root canal is no longer booked as 30.
 */
describe('<BookAppointmentDialog> — service and duration', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(appointmentsApi.slots).mockReset().mockResolvedValue({ date: day, provider_id: 'u2', duration: 30, step: 30, holiday: false, slots: [{ start_time: '11:00', end_time: '11:30' }] });
    vi.mocked(appointmentsApi.visitCategory).mockReset().mockResolvedValue(newConsultation);
    vi.mocked(appointmentsApi.nextAvailable).mockReset();
    vi.mocked(appointmentsApi.book).mockReset().mockResolvedValue({ id: 'a9' } as appointmentsApi.Appointment);
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [rootCanal, cleaning, antibiotic] });
  });

  it("offers the branch's bookable services; choosing one sets its length and reloads the slots at that length", async () => {
    renderDialog();
    await servicesListed();
    await waitFor(() => expect(appointmentsApi.slots).toHaveBeenCalledWith({ provider_id: 'u2', date: day }));
    expect(serviceSelect()).toHaveValue('');
    expect(durationSelect()).toHaveDisplayValue("Provider's usual length");
    expect(within(serviceSelect()).getByRole('option', { name: 'Cleaning (30 minutes)' })).toBeInTheDocument();
    // a medication line is not something an appointment is booked for
    expect(within(serviceSelect()).queryByRole('option', { name: /Amoxicillin/ })).toBeNull();

    await userEvent.selectOptions(serviceSelect(), 's1');
    expect(durationSelect()).toHaveValue('90');
    await waitFor(() => expect(appointmentsApi.slots).toHaveBeenLastCalledWith({ provider_id: 'u2', date: day, duration: 90, service_id: 's1' }));
  });

  it('books with the chosen service and an overridden length — *Next available* searches at that length too', async () => {
    vi.mocked(appointmentsApi.nextAvailable).mockResolvedValue({ date: day, start_time: '11:00', end_time: '13:00', duration: 120 });
    renderDialog();
    await servicesListed();
    await userEvent.selectOptions(serviceSelect(), 's1');
    await userEvent.selectOptions(durationSelect(), '120');
    expect(serviceSelect()).toHaveValue('s1');
    await waitFor(() => expect(appointmentsApi.slots).toHaveBeenLastCalledWith({ provider_id: 'u2', date: day, duration: 120, service_id: 's1' }));

    await userEvent.click(screen.getByRole('button', { name: 'Next available' }));
    expect(appointmentsApi.nextAvailable).toHaveBeenCalledWith({ provider_id: 'u2', from: day, duration: 120, service_id: 's1' });
    await waitFor(() => expect(screen.getByRole('radio', { name: /11:00/ })).toHaveAttribute('aria-checked', 'true'));

    await userEvent.click(screen.getByRole('button', { name: 'Book appointment' }));
    await waitFor(() =>
      expect(appointmentsApi.book).toHaveBeenCalledWith(expect.objectContaining({ patient_id: 'p1', provider_id: 'u2', date: day, start_time: '11:00', service_id: 's1', duration: 120 }))
    );
  });

  it('keeps a picked time while it is still free at the new length, and clears it when it is not', async () => {
    renderDialog({ start_time: '11:00' });
    await servicesListed();
    await waitFor(() => expect(screen.getByRole('radio', { name: /11:00/ })).toHaveAttribute('aria-checked', 'true'));

    vi.mocked(appointmentsApi.slots).mockResolvedValue({ date: day, provider_id: 'u2', duration: 90, step: 30, holiday: false, slots: [{ start_time: '11:00', end_time: '12:30' }] });
    await userEvent.selectOptions(serviceSelect(), 's1');
    expect(await screen.findByText('Duration 90 minutes')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('radio', { name: /11:00/ })).toHaveAttribute('aria-checked', 'true'));

    vi.mocked(appointmentsApi.slots).mockResolvedValue({ date: day, provider_id: 'u2', duration: 120, step: 30, holiday: false, slots: [{ start_time: '09:00', end_time: '11:00' }] });
    await userEvent.selectOptions(durationSelect(), '120');
    await waitFor(() => expect(screen.getByRole('radio', { name: /09:00/ })).toHaveAttribute('aria-checked', 'false'));
    expect(screen.getByText('Duration 120 minutes')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /11:00/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Book appointment' })).toBeDisabled();
  });

  it('shows no Service select to a user who may not read services — the length can still be chosen', async () => {
    const noServices = { ...adminUser, permissions: adminUser.permissions.filter((p) => p !== 'services:read') };
    renderPage(<BookAppointmentDialog open onClose={vi.fn()} onBooked={vi.fn()} providers={[drA, drB]} rooms={[]} initial={{ patient, provider_id: 'u2', date: day }} />, {
      route: '/appointments',
      path: '/appointments',
      user: noServices,
    });
    await screen.findByRole('radio', { name: /11:00/ });
    expect(within(screen.getByRole('dialog')).queryByRole('combobox', { name: 'Service' })).toBeNull();
    expect(servicesApi.list).not.toHaveBeenCalled();

    await userEvent.selectOptions(durationSelect(), '60');
    await waitFor(() => expect(appointmentsApi.slots).toHaveBeenLastCalledWith({ provider_id: 'u2', date: day, duration: 60 }));
  });

  it('opens a rebooking on its service and length (Rebook) and books with them', async () => {
    renderDialog({ type: 'follow_up', service_id: 's2', duration: 45, start_time: '11:00', notes: 'Bring X-rays', rebooked_from: { id: 'a1', number: 'APT-00009' } });
    await waitFor(() => expect(serviceSelect()).toHaveDisplayValue('Cleaning (30 minutes)'));
    // the rebooked appointment's own length wins over the service's
    expect(durationSelect()).toHaveValue('45');
    expect(appointmentsApi.slots).toHaveBeenCalledWith({ provider_id: 'u2', date: day, duration: 45, service_id: 's2' });
    await waitFor(() => expect(screen.getByRole('radio', { name: /11:00/ })).toHaveAttribute('aria-checked', 'true'));

    await userEvent.click(screen.getByRole('button', { name: 'Book appointment' }));
    await waitFor(() =>
      expect(appointmentsApi.book).toHaveBeenCalledWith(expect.objectContaining({ start_time: '11:00', service_id: 's2', duration: 45, rebooked_from: 'a1', notes: 'Bring X-rays' }))
    );
  });

  it('keeps a carried-over service that is no longer offered, under its own name', async () => {
    renderDialog({ service_id: 'gone', service_name: 'Old whitening', duration: 60 });
    await servicesListed();
    expect(serviceSelect()).toHaveDisplayValue('Old whitening');
    expect(durationSelect()).toHaveValue('60');
    await waitFor(() => expect(appointmentsApi.slots).toHaveBeenCalledWith({ provider_id: 'u2', date: day, duration: 60, service_id: 'gone' }));
  });

  it('names the services and lengths in Arabic', async () => {
    await switchLanguage('ar');
    renderDialog();
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog.querySelector('select[name="service_id"] option[value="s1"]')).toHaveTextContent('علاج العصب (90 دقيقة)'));
    expect(dialog.querySelector('select[name="service_id"] option[value="s2"]')).toHaveTextContent('Cleaning (30 دقيقة)');
    expect(dialog.querySelector('select[name="duration"] option[value="15"]')).toHaveTextContent('15 دقيقة');
    await switchLanguage('en');
  });
});
