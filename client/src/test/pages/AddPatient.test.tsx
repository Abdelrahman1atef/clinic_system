import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import AddPatient from '../../pages/AddPatient';
import * as patientsApi from '../../api/patients';
import * as consentApi from '../../api/consent';
import { fillRequiredPatientFields } from '../patients/required-fields';
import { flushRouteCommit, renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, makeApiError } from '../mocks/api';

vi.mock('../../api/patients');
vi.mock('../../api/consent');
vi.mock('../../api/clinical-catalog', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/clinical-catalog')>()), patientOptions: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 100 })) }));

const BookingProbe = () => {
  const state = useLocation().state as { bookPatient?: { patient_number: string } } | null;
  return <p>{`booking for ${state?.bookPatient?.patient_number ?? '-'}`}</p>;
};

describe('<AddPatient>', () => {
  beforeEach(() => {
    vi.mocked(patientsApi.create).mockReset();
    vi.mocked(patientsApi.duplicates).mockReset();
    vi.mocked(patientsApi.duplicates).mockResolvedValue([]);
  });

  it('shows each field error under its control, and no summary over fields that already say it (Q3)', async () => {
    vi.mocked(patientsApi.create).mockRejectedValue(
      makeApiError(400, 'Validation failed', { phone: 'Phone is required', first_name: 'First name is required' })
    );
    renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new' });
    // The registration has to reach the server for its envelope to be mapped: the fields the client refuses itself are filled first.
    await userEvent.type(screen.getByLabelText(/First Name/), 'Sara');
    await userEvent.type(screen.getByLabelText(/Last Name/), 'Ali');
    await userEvent.type(screen.getByLabelText(/^Phone/), '+966500000001');
    fillRequiredPatientFields();
    await userEvent.click(screen.getByRole('button', { name: 'Register Patient' }));

    const alerts = await screen.findAllByRole('alert');
    const texts = alerts.map((a) => a.textContent);
    expect(texts).toEqual(expect.arrayContaining(['Phone is required', 'First name is required']));
    // The server's generic sentence is not repeated over fields that name themselves.
    expect(texts).not.toContain('Validation failed');
    // The last-name control has no error
    expect(screen.getByLabelText(/Last Name/)).not.toHaveAttribute('aria-invalid');
    expect(screen.getByLabelText(/^Phone/)).toHaveAttribute('aria-invalid', 'true');
  });

  it('clears a field error once the user edits that field', async () => {
    vi.mocked(patientsApi.create).mockRejectedValue(makeApiError(400, 'Validation failed', { phone: 'Phone is required' }));
    renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new' });
    // Everything the client checks itself is filled, so the refusal that comes back is the server's, on the phone.
    await userEvent.type(screen.getByLabelText(/First Name/), 'Sara');
    await userEvent.type(screen.getByLabelText(/Last Name/), 'Ali');
    await userEvent.type(screen.getByLabelText(/^Phone/), '+966500000001');
    fillRequiredPatientFields();
    await userEvent.click(screen.getByRole('button', { name: 'Register Patient' }));
    expect(await screen.findByText('Phone is required')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/^Phone/), '+966500000000');
    expect(screen.queryByText('Phone is required')).toBeNull();
  });

  it('submits the gender picked with one click and navigates to the new profile (014 S001-2)', async () => {
    vi.mocked(patientsApi.create).mockResolvedValue({ id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active' });
    renderPage(<AddPatient />, {
      route: '/patients/new',
      path: '/patients/new',
      extraRoutes: <Route path="/patients/:id" element={<p>profile page</p>} />,
    });
    await userEvent.type(screen.getByLabelText(/First Name/), 'Sara');
    await userEvent.type(screen.getByLabelText(/Last Name/), 'Ali');
    await userEvent.type(screen.getByLabelText(/^Phone/), '+966500000001');
    await userEvent.click(screen.getByRole('radio', { name: 'Female' }));
    // A registration also needs a date of birth before it leaves the form (the gender is the one picked above).
    fillRequiredPatientFields('1990-05-01', 'Female');
    await userEvent.click(screen.getByRole('button', { name: 'Register Patient' }));
    await waitFor(() => expect(patientsApi.create).toHaveBeenCalledWith(expect.objectContaining({ gender: 'female', branch_id: 'br1' })));
    await flushRouteCommit(() => screen.queryByText('profile page') !== null);
    expect(await screen.findByText('profile page')).toBeInTheDocument();
  });

  it('warns about possible duplicates once phone, first and last name are filled, without blocking submission', async () => {
    vi.mocked(patientsApi.duplicates).mockResolvedValue([
      { id: 'dup1', patient_number: 'P-00002', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active' },
    ]);
    vi.mocked(patientsApi.create).mockResolvedValue({ id: 'p1', patient_number: 'P-00003', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active' });
    renderPage(<AddPatient />, {
      route: '/patients/new',
      path: '/patients/new',
      extraRoutes: <Route path="/patients/:id" element={<p>profile page</p>} />,
    });
    await userEvent.type(screen.getByLabelText(/First Name/), 'Sara');
    await userEvent.type(screen.getByLabelText(/Last Name/), 'Ali');
    await userEvent.type(screen.getByLabelText(/^Phone/), '+966500000001');

    await waitFor(() => expect(patientsApi.duplicates).toHaveBeenCalledWith({ phone: '+966500000001', first_name: 'Sara', last_name: 'Ali' }), {
      timeout: 2000,
    });
    expect(await screen.findByText(/Possible duplicate patients found/)).toBeInTheDocument();
    // F-009: it sticks to the top of the visible page and is announced politely, so typing the phone further down never hides it
    expect(screen.getByTestId('duplicate-warning')).toHaveClass('sticky');
    expect(screen.getByTestId('duplicate-warning')).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByText(/P-00002/)).toBeInTheDocument();

    fillRequiredPatientFields();
    await userEvent.click(screen.getByRole('button', { name: 'Register Patient' }));
    await waitFor(() => expect(patientsApi.create).toHaveBeenCalled());
    await flushRouteCommit(() => screen.queryByText('profile page') !== null);
    expect(await screen.findByText('profile page')).toBeInTheDocument();
  });

  it('does not preselect a gender, and asks for one instead of sending a blank (013 B001-2)', async () => {
    vi.mocked(patientsApi.create).mockResolvedValue({ id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active' });
    renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new', extraRoutes: <Route path="/patients/:id" element={<p>profile page</p>} /> });
    const gender = screen.getByRole('radiogroup', { name: 'Gender' });
    expect(within(gender).getAllByRole('radio').every((r) => r.getAttribute('aria-checked') === 'false')).toBe(true);
    await userEvent.type(screen.getByLabelText(/First Name/), 'Sara');
    await userEvent.type(screen.getByLabelText(/Last Name/), 'Ali');
    await userEvent.type(screen.getByLabelText(/^Phone/), '+966500000001');
    fireEvent.change(screen.getByLabelText(/Date of Birth/), { target: { value: '1990-05-01' } });
    await userEvent.click(screen.getByRole('button', { name: 'Register Patient' }));
    // `validateCreatePatient` requires a gender (patient.validator.ts:93), so nothing is sent and the field says so. The old assertion here -
    // that a blank gender reached the server - only held because the API was mocked.
    expect(await screen.findByText('Choose Gender.')).toBeInTheDocument();
    expect(patientsApi.create).not.toHaveBeenCalled();
  });

  it('marks an inactive duplicate with its status (013 B008-3)', async () => {
    vi.mocked(patientsApi.duplicates).mockResolvedValue([
      { id: 'dup1', patient_number: 'P-00002', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'inactive' },
      { id: 'dup2', patient_number: 'P-00005', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active' },
    ]);
    renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new' });
    await userEvent.type(screen.getByLabelText(/First Name/), 'Sara');
    await userEvent.type(screen.getByLabelText(/Last Name/), 'Ali');
    await userEvent.type(screen.getByLabelText(/^Phone/), '+966500000001');
    const inactive = await screen.findByText(/P-00002/, {}, { timeout: 2000 });
    expect(inactive.closest('li')).toHaveTextContent('Inactive');
    expect(screen.getByText(/P-00005/).closest('li')).not.toHaveTextContent('Inactive');
  });

  // ---- 014 US1 --------------------------------------------------------------------------------------
  const bookingRoute = <Route path="/appointments" element={<BookingProbe />} />;

  it('registers and opens the booking dialog for the new patient (S008-1)', async () => {
    vi.mocked(patientsApi.create).mockResolvedValue({ id: 'p9', patient_number: 'P-00009', first_name: 'Nour', last_name: 'Walk', phone: '+966500000009', status: 'active' });
    renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new', extraRoutes: bookingRoute });
    await userEvent.type(screen.getByLabelText(/First Name/), 'Nour');
    await userEvent.type(screen.getByLabelText(/Last Name/), 'Walk');
    await userEvent.type(screen.getByLabelText(/^Phone/), '+966500000009');
    fillRequiredPatientFields();
    await userEvent.click(screen.getByRole('button', { name: 'Register and book' }));
    expect(await screen.findByText('booking for P-00009')).toBeInTheDocument();
    expect(patientsApi.create).toHaveBeenCalledTimes(1);
  });

  it('books an existing match from the duplicate warning without registering anyone (S008-3)', async () => {
    vi.mocked(patientsApi.duplicates).mockResolvedValue([
      { id: 'dup1', patient_number: 'P-00002', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active' },
    ]);
    renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new', extraRoutes: bookingRoute });
    await userEvent.type(screen.getByLabelText(/First Name/), 'Sara');
    await userEvent.type(screen.getByLabelText(/Last Name/), 'Ali');
    await userEvent.type(screen.getByLabelText(/^Phone/), '+966500000001');
    await userEvent.click(await screen.findByRole('button', { name: 'Book for this patient' }, { timeout: 2000 }));
    expect(await screen.findByText('booking for P-00002')).toBeInTheDocument();
    expect(patientsApi.create).not.toHaveBeenCalled();
  });

  it('offers neither booking shortcut without appointment create access', async () => {
    vi.mocked(patientsApi.duplicates).mockResolvedValue([
      { id: 'dup1', patient_number: 'P-00002', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active' },
    ]);
    renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new', user: { ...adminUser, permissions: ['patients:read', 'patients:create'] } });
    expect(screen.queryByRole('button', { name: 'Register and book' })).toBeNull();
    await userEvent.type(screen.getByLabelText(/First Name/), 'Sara');
    await userEvent.type(screen.getByLabelText(/Last Name/), 'Ali');
    await userEvent.type(screen.getByLabelText(/^Phone/), '+966500000001');
    await screen.findByText(/P-00002/, {}, { timeout: 2000 });
    expect(screen.queryByRole('button', { name: 'Book for this patient' })).toBeNull();
  });

  // ---- 024 US6 T038 (FR-027, MVP v1.19 §14 rules 1–2 and 19): the communication choices at registration -------------
  describe('communication choices', () => {
    const created = { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active' as const };
    const TabProbe = () => {
      const location = useLocation();
      return <p>{`profile ${location.pathname}${location.search}`}</p>;
    };
    const profileRoute = <Route path="/patients/:id" element={<TabProbe />} />;
    const fillRequired = async () => {
      await userEvent.type(screen.getByLabelText(/First Name/), 'Sara');
      await userEvent.type(screen.getByLabelText(/Last Name/), 'Ali');
      await userEvent.type(screen.getByLabelText(/^Phone/), '+966500000001');
      // The two fields a registration has always been refused without (patient.validator.ts `validateCreatePatient`).
      fillRequiredPatientFields();
    };

    beforeEach(async () => {
      await switchLanguage('en');
      vi.mocked(consentApi.update).mockReset().mockResolvedValue({} as consentApi.Consent);
      vi.mocked(patientsApi.create).mockResolvedValue(created);
    });

    it('shows the defaults and sends no consent request when they are left alone (US6 scenario 1)', async () => {
      renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new', extraRoutes: profileRoute });
      const choices = screen.getByRole('group', { name: 'Communication preferences' });
      expect(within(choices).getByRole('checkbox', { name: 'WhatsApp messages' })).toBeChecked();
      expect(within(choices).getByRole('checkbox', { name: 'SMS messages' })).toBeChecked();
      expect(within(choices).getByRole('checkbox', { name: 'E-mail messages' })).toBeChecked();
      expect(within(choices).getByRole('checkbox', { name: 'Marketing messages' })).not.toBeChecked();
      await fillRequired();
      await userEvent.click(screen.getByRole('button', { name: 'Register Patient' }));
      expect(await screen.findByText('profile /patients/p1')).toBeInTheDocument();
      expect(consentApi.update).not.toHaveBeenCalled();
    });

    it('marketing ticked (1 click, In person pre-set) is recorded for the new patient', async () => {
      renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new', extraRoutes: profileRoute });
      await fillRequired();
      await userEvent.click(screen.getByRole('checkbox', { name: 'Marketing messages' }));
      expect(screen.getByRole('radio', { name: 'In person' })).toHaveAttribute('aria-checked', 'true');
      await userEvent.click(screen.getByRole('button', { name: 'Register Patient' }));
      await waitFor(() => expect(consentApi.update).toHaveBeenCalledWith('p1', { marketing_opt_in: true, marketing_method: 'in_person' }));
      expect(vi.mocked(patientsApi.create).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(consentApi.update).mock.invocationCallOrder[0]);
      expect(await screen.findByText('profile /patients/p1')).toBeInTheDocument();
    });

    it('records the choices on the Register and book path too', async () => {
      renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new', extraRoutes: <Route path="/appointments" element={<BookingProbe />} /> });
      await fillRequired();
      await userEvent.click(screen.getByRole('checkbox', { name: 'SMS messages' }));
      await userEvent.click(screen.getByRole('checkbox', { name: 'Marketing messages' }));
      await userEvent.click(screen.getByRole('radio', { name: 'By phone' }));
      await userEvent.click(screen.getByRole('button', { name: 'Register and book' }));
      expect(await screen.findByText('booking for P-00001')).toBeInTheDocument();
      expect(consentApi.update).toHaveBeenCalledWith('p1', { sms_opt_in: false, marketing_opt_in: true, marketing_method: 'phone' });
    });

    it('a refused consent save keeps the patient registered and warns with a link to the Messages tab', async () => {
      vi.mocked(consentApi.update).mockRejectedValue(makeApiError(403, 'You do not have permission'));
      renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new', extraRoutes: profileRoute });
      await fillRequired();
      await userEvent.click(screen.getByRole('checkbox', { name: 'Marketing messages' }));
      await userEvent.click(screen.getByRole('button', { name: 'Register Patient' }));
      expect(await screen.findByText('profile /patients/p1')).toBeInTheDocument();
      expect(screen.getByText('The patient is registered, but the communication preferences were not saved: You do not have permission')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Open Messages' }));
      expect(await screen.findByText('profile /patients/p1?tab=messages')).toBeInTheDocument();
      expect(patientsApi.create).toHaveBeenCalledTimes(1);
    });

    it('shows the choices read-only without Patients Update and sends nothing (US6 scenario 3)', async () => {
      renderPage(<AddPatient />, {
        route: '/patients/new', path: '/patients/new', extraRoutes: profileRoute, user: { ...adminUser, permissions: ['patients:read', 'patients:create'] },
      });
      expect(screen.getByRole('checkbox', { name: 'Marketing messages' })).toBeDisabled();
      expect(screen.getByText('You can view these preferences but not change them')).toBeInTheDocument();
      await fillRequired();
      await userEvent.click(screen.getByRole('button', { name: 'Register Patient' }));
      expect(await screen.findByText('profile /patients/p1')).toBeInTheDocument();
      expect(consentApi.update).not.toHaveBeenCalled();
    });

    it('offers the choices in Arabic', async () => {
      await switchLanguage('ar');
      renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new' });
      const choices = screen.getByRole('group', { name: 'تفضيلات التواصل' });
      await userEvent.click(within(choices).getByRole('checkbox', { name: 'الرسائل التسويقية' }));
      expect(within(choices).getByRole('radio', { name: 'حضوريًا' })).toHaveAttribute('aria-checked', 'true');
    });
  });
});
