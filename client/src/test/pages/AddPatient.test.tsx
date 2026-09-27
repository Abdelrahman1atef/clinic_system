import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import AddPatient from '../../pages/AddPatient';
import * as patientsApi from '../../api/patients';
import { renderPage } from '../render';
import { adminUser, makeApiError } from '../mocks/api';

vi.mock('../../api/patients');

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

  it('shows each field error under its control plus a summary banner (Q3)', async () => {
    vi.mocked(patientsApi.create).mockRejectedValue(
      makeApiError(400, 'Validation failed', { phone: 'Phone is required', first_name: 'First name is required' })
    );
    renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new' });
    await userEvent.click(screen.getByRole('button', { name: 'Register Patient' }));

    const alerts = await screen.findAllByRole('alert');
    const texts = alerts.map((a) => a.textContent);
    expect(texts).toEqual(expect.arrayContaining(['Validation failed', 'Phone is required', 'First name is required']));
    // The last-name control has no error
    expect(screen.getByLabelText(/Last Name/)).not.toHaveAttribute('aria-invalid');
    expect(screen.getByLabelText(/^Phone/)).toHaveAttribute('aria-invalid', 'true');
  });

  it('clears a field error once the user edits that field', async () => {
    vi.mocked(patientsApi.create).mockRejectedValue(makeApiError(400, 'Validation failed', { phone: 'Phone is required' }));
    renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new' });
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
    await userEvent.click(screen.getByRole('button', { name: 'Register Patient' }));
    await waitFor(() => expect(patientsApi.create).toHaveBeenCalledWith(expect.objectContaining({ gender: 'female', branch_id: 'br1' })));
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
    expect(screen.getByText(/P-00002/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Register Patient' }));
    await waitFor(() => expect(patientsApi.create).toHaveBeenCalled());
    expect(await screen.findByText('profile page')).toBeInTheDocument();
  });

  it('does not preselect a gender and omits it when left blank (013 B001-2)', async () => {
    vi.mocked(patientsApi.create).mockResolvedValue({ id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active' });
    renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new', extraRoutes: <Route path="/patients/:id" element={<p>profile page</p>} /> });
    const gender = screen.getByRole('radiogroup', { name: 'Gender' });
    expect(within(gender).getAllByRole('radio').every((r) => r.getAttribute('aria-checked') === 'false')).toBe(true);
    await userEvent.type(screen.getByLabelText(/First Name/), 'Sara');
    await userEvent.type(screen.getByLabelText(/Last Name/), 'Ali');
    await userEvent.type(screen.getByLabelText(/^Phone/), '+966500000001');
    await userEvent.click(screen.getByRole('button', { name: 'Register Patient' }));
    await waitFor(() => expect(patientsApi.create).toHaveBeenCalled());
    expect(vi.mocked(patientsApi.create).mock.calls[0][0].gender).toBeUndefined();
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
});
