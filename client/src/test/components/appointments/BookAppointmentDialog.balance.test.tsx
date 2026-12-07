import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { BookAppointmentDialog } from '../../../components/appointments/BookAppointmentDialog';
import * as appointmentsApi from '../../../api/appointments';
import * as patientsApi from '../../../api/patients';
import * as treatmentPlansApi from '../../../api/treatment-plans';
import type * as providersApi from '../../../api/providers';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';
import { addDays, localToday } from '../../../utils/date';

vi.mock('../../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/appointments')>();
  return { ...actual, slots: vi.fn(), nextAvailable: vi.fn(), book: vi.fn(), visitCategory: vi.fn() };
});
vi.mock('../../../api/patients');
vi.mock('../../../api/treatment-plans', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/treatment-plans')>()), listForPatient: vi.fn(async () => ({ items: [] })) }));
// Audit A2-2: the dialog's Service select lists the branch's services.
vi.mock('../../../api/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/services')>();
  return { ...actual, list: vi.fn(async () => ({ items: [] })) };
});

const dr: providersApi.Provider = { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, email: 'd@c.com', specialty: null, branch_id: 'br1' };
const patient = { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active' } as patientsApi.Patient;
const day = addDays(localToday(), 3);

const reader = {
  ...adminUser,
  permissions: [...adminUser.permissions, 'invoices:read'],
  scopes: { ...adminUser.scopes, 'invoices:read': 'all' },
  organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' },
};

const renderDialog = (user: typeof adminUser) =>
  renderPage(<BookAppointmentDialog open onClose={vi.fn()} onBooked={vi.fn()} providers={[dr]} rooms={[]} initial={{ patient, provider_id: 'u2', date: day }} />, {
    route: '/appointments',
    path: '/appointments',
    user,
  });

/** 022 US5 (research R11): booking warns when the picked patient owes money — and never blocks. */
describe('<BookAppointmentDialog> — outstanding balance warning', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(appointmentsApi.slots).mockReset().mockResolvedValue({ date: day, provider_id: 'u2', duration: 30, step: 30, holiday: false, slots: [{ start_time: '11:00', end_time: '11:30' }] });
    vi.mocked(appointmentsApi.visitCategory).mockReset().mockRejectedValue(new Error('none'));
    vi.mocked(patientsApi.balance).mockReset();
    vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [] } as never);
  });

  it('warns that the patient owes an amount when the user may read invoices', async () => {
    vi.mocked(patientsApi.balance).mockResolvedValue({ billed: '200.00', paid: '0.00', credits: '0.00', outstanding: '200.00', credit_due: '0.00', insurer_pending: '0.00', currency: 'SAR' });
    renderDialog(reader as typeof adminUser);
    expect(await screen.findByText(/This patient owes .*200\.00/)).toBeInTheDocument();
    expect(patientsApi.balance).toHaveBeenCalledWith('p1');
    // never blocks: the slot can still be picked and the booking button is not disabled by the warning
    expect(await screen.findByRole('radio', { name: /11:00/ })).toBeEnabled();
  });

  it('says nothing when nothing is owed, and reads nothing without Invoices Read', async () => {
    vi.mocked(patientsApi.balance).mockResolvedValue({ billed: '200.00', paid: '200.00', credits: '0.00', outstanding: '0.00', credit_due: '0.00', insurer_pending: '0.00', currency: 'SAR' });
    const first = renderDialog(reader as typeof adminUser);
    await waitFor(() => expect(patientsApi.balance).toHaveBeenCalled());
    expect(screen.queryByText(/This patient owes/)).toBeNull();
    first.unmount();

    vi.mocked(patientsApi.balance).mockClear();
    renderDialog(adminUser);
    await screen.findByRole('radio', { name: /11:00/ });
    expect(patientsApi.balance).not.toHaveBeenCalled();
  });
});
