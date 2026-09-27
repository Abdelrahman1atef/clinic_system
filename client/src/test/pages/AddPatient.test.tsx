import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import AddPatient from '../../pages/AddPatient';
import * as patientsApi from '../../api/patients';
import { renderPage } from '../render';
import { makeApiError } from '../mocks/api';

vi.mock('../../api/patients');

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

  it('submits the gender from the Select and navigates to the new profile', async () => {
    vi.mocked(patientsApi.create).mockResolvedValue({ id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active' });
    renderPage(<AddPatient />, {
      route: '/patients/new',
      path: '/patients/new',
      extraRoutes: <Route path="/patients/:id" element={<p>profile page</p>} />,
    });
    await userEvent.type(screen.getByLabelText(/First Name/), 'Sara');
    await userEvent.type(screen.getByLabelText(/Last Name/), 'Ali');
    await userEvent.type(screen.getByLabelText(/^Phone/), '+966500000001');
    await userEvent.selectOptions(screen.getByLabelText(/Gender/), 'female');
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
    expect(screen.getByLabelText(/Gender/)).toHaveValue('');
    expect(screen.getByRole('option', { name: 'Not specified' })).toBeInTheDocument();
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
});
