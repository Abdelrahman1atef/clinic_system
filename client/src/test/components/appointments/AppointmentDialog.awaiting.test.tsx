import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppointmentDialog } from '../../../components/appointments/AppointmentDialog';
import * as appointmentsApi from '../../../api/appointments';
import * as invoicesApi from '../../../api/invoices';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';
import { localToday } from '../../../utils/date';

vi.mock('../../../api/appointments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/appointments')>()),
  get: vi.fn(),
  checkIn: vi.fn(),
  checkInInvoice: vi.fn(),
  admitUnpaid: vi.fn(),
}));
vi.mock('../../../api/invoices');
vi.mock('../../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/intake')>();
  const fns = { getForAppointment: vi.fn(async () => null), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
});

const appt = (over: Partial<appointmentsApi.Appointment> = {}): appointmentsApi.Appointment => ({
  id: 'a1', branch_id: 'br1', patient_id: 'p1', provider_id: 'u2', room_id: null, service_id: null, appointment_number: 'APT-00009', date: `${localToday()}T00:00:00.000Z`,
  start_time: '09:00', end_time: '09:30', duration: 30, type: 'new', status: 'awaiting_payment', priority: 'normal', chief_complaint: null, notes: null,
  check_in_time: new Date().toISOString(), check_out_time: null, cancellation_reason: null, source: 'phone', rescheduled_from: null, rebooked_from: null, created_at: '',
  updated_at: '2026-10-23T10:00:00.000Z',
  patient: { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', first_name_ar: null, last_name_ar: null, phone: '+966500000001', no_show_count: 0, no_show_flag: false },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, specialty: null },
  room: null, service: null,
  ...over,
});

const desk = {
  ...adminUser,
  permissions: [...adminUser.permissions, 'invoices:read', 'invoices:create', 'payments:create'],
  scopes: { ...adminUser.scopes, 'invoices:read': 'all', 'invoices:create': 'all', 'payments:create': 'all' },
  organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' },
};

const draft = {
  id: 'ci1', invoice_number: null, status: 'draft', appointment_id: 'a1', encounter: null, items: [], warnings: [],
  patient: { id: 'p1', name: 'Sara Ali', name_ar: null, patient_number: 'P-00001' }, patient_balance: '230.00', total: '230.00', currency: 'SAR',
} as unknown as invoicesApi.Invoice;

/** 039 (MVP v1.35 §8 rule 22): the appointment dialog of a patient paying at the desk. */
describe('<AppointmentDialog> — 039 Awaiting payment', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(appointmentsApi.checkInInvoice).mockReset().mockResolvedValue({ invoice: draft, created: false });
    vi.mocked(appointmentsApi.admitUnpaid).mockReset().mockResolvedValue(appt({ status: 'checked_in' }));
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(draft);
  });

  it('shows the status and offers Take payment and Let in without payment, never Check in', async () => {
    renderPage(<AppointmentDialog appointment={appt()} onClose={vi.fn()} onChanged={vi.fn()} />, { user: desk as typeof adminUser });
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Awaiting payment')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Take payment' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Let in without payment' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Check in' })).toBeNull();
  });

  it('Take payment opens the payment dialog on the check-in invoice', async () => {
    const user = userEvent.setup();
    renderPage(<AppointmentDialog appointment={appt()} onClose={vi.fn()} onChanged={vi.fn()} />, { user: desk as typeof adminUser });
    await user.click(await screen.findByRole('button', { name: 'Take payment' }));
    await waitFor(() => expect(appointmentsApi.checkInInvoice).toHaveBeenCalledWith('a1'));
    expect(await screen.findByRole('dialog', { name: /payment/i })).toBeInTheDocument();
  });

  it('Let in without payment sends the reason and hands back the admitted appointment', async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    renderPage(<AppointmentDialog appointment={appt()} onClose={vi.fn()} onChanged={onChanged} />, { user: desk as typeof adminUser });
    await user.click(await screen.findByRole('button', { name: 'Let in without payment' }));
    const letIn = await screen.findByRole('dialog', { name: 'Let in without payment' });
    await user.type(within(letIn).getByRole('textbox', { name: /Reason/ }), 'Pays at the next visit');
    await user.click(within(letIn).getByRole('button', { name: 'Let in' }));
    await waitFor(() => expect(appointmentsApi.admitUnpaid).toHaveBeenCalledWith('a1', 'Pays at the next visit'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ status: 'checked_in' })));
  });

  it('keeps the admission explanation visible when management opens the appointment', async () => {
    const admitted = appt({ status: 'checked_in', unpaid_admission_reason: 'Card terminal unavailable' });
    vi.mocked(appointmentsApi.get).mockResolvedValue(admitted);
    renderPage(<AppointmentDialog appointment={admitted} onClose={vi.fn()} onChanged={vi.fn()} />, { user: desk as typeof adminUser });
    expect(await screen.findByText('Admitted before consultation payment. Reception reason: Card terminal unavailable')).toBeInTheDocument();
  });
});
