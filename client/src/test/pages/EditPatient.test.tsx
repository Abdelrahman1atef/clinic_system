import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import EditPatient from '../../pages/EditPatient';
import * as patientsApi from '../../api/patients';
import * as coverageApi from '../../api/coverage';
import * as insuranceCompaniesApi from '../../api/insurance-companies';
import { flushRouteCommit, renderPage } from '../render';
import { makeApiError } from '../mocks/api';

vi.mock('../../api/patients');
vi.mock('../../api/coverage');
vi.mock('../../api/insurance-companies');
vi.mock('../../api/clinical-catalog', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/clinical-catalog')>()), patientOptions: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 100 })) }));

const stored: patientsApi.Patient = {
  id: 'p1',
  patient_number: 'P-00001',
  first_name: 'Sara',
  last_name: 'Ali',
  phone: '+966500000001',
  email: 'sara@example.com',
  gender: 'female',
  date_of_birth: '1990-05-01T00:00:00.000Z',
  allergies: ['Penicillin'],
  chronic_conditions: [],
  current_medications: [],
  tags: ['VIP'],
  status: 'active',
};

const renderEdit = () =>
  renderPage(<EditPatient />, {
    route: '/patients/p1/edit',
    path: '/patients/:id/edit',
    extraRoutes: <Route path="/patients/:id" element={<p>profile page</p>} />,
  });

describe('<EditPatient> (013 B008-2)', () => {
  beforeEach(() => {
    vi.mocked(patientsApi.get).mockReset().mockResolvedValue(stored);
    vi.mocked(patientsApi.update).mockReset().mockResolvedValue(stored);
  });

  it('pre-fills every field from the stored patient', async () => {
    renderEdit();
    expect(await screen.findByLabelText(/First Name/)).toHaveValue('Sara');
    expect(screen.getByLabelText(/^Phone/)).toHaveValue('+966500000001');
    expect(screen.getByLabelText(/Date of Birth/)).toHaveValue('1990-05-01');
    expect(screen.getByRole('radio', { name: 'Female' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('button', { name: 'Remove Penicillin' })).toBeInTheDocument();
  });

  it('sends only the changed fields, clears an emptied one with null, and returns to the profile', async () => {
    renderEdit();
    const allergies = await screen.findByRole('combobox', { name: /Allergies/ });
    await userEvent.click(allergies);
    await userEvent.type(allergies, 'Latex');
    await userEvent.click(await screen.findByRole('option', { name: 'Add "Latex"' }));
    await userEvent.clear(screen.getByLabelText(/^Phone/));
    await userEvent.type(screen.getByLabelText(/^Phone/), '0501234567');
    await userEvent.clear(screen.getByLabelText(/Email/));
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(patientsApi.update).toHaveBeenCalledWith('p1', { phone: '0501234567', email: null, allergies: ['Penicillin', 'Latex'] })
    );
    await flushRouteCommit(() => screen.queryByText('profile page') !== null);
    expect(await screen.findByText('profile page')).toBeInTheDocument();
  });

  it('shows a server field error under its control and stays on the form', async () => {
    // The refusal is the server's, so the field it names is one the client lets through: an empty first name is now refused on the field
    // before anything is sent, and a malformed phone number is not.
    vi.mocked(patientsApi.update).mockRejectedValue(makeApiError(400, 'Validation failed', { phone: 'Enter a valid phone number' }));
    renderEdit();
    const phone = await screen.findByLabelText(/^Phone/);
    await userEvent.clear(phone);
    await userEvent.type(phone, '123');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Enter a valid phone number')).toBeInTheDocument();
    // The request really went out: the message can only come from the server's envelope, applied to the field it named.
    expect(patientsApi.update).toHaveBeenCalledTimes(1);
    expect(phone).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText('profile page')).toBeNull();
  });

  it('shows the not-found state for an unknown patient', async () => {
    vi.mocked(patientsApi.get).mockRejectedValue(makeApiError(404, 'Patient not found'));
    renderEdit();
    expect(await screen.findByText('Patient not found')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'File type and insurance' })).toBeNull();
  });

  it('opens the file type and insurance from the page (021 US19 — an entry point of the coverage dialog)', async () => {
    vi.mocked(coverageApi.history).mockReset().mockResolvedValue([]);
    vi.mocked(insuranceCompaniesApi.list).mockReset().mockResolvedValue([]);
    renderEdit();
    await userEvent.click(await screen.findByRole('button', { name: 'File type and insurance' }));
    expect(await screen.findByRole('dialog', { name: 'File type and insurance' })).toBeInTheDocument();
    await waitFor(() => expect(coverageApi.history).toHaveBeenCalledWith('p1'));
  });
});
