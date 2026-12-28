import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import AddPatient from '../../pages/AddPatient';
import * as patientsApi from '../../api/patients';
import { fillRequiredPatientFields } from '../patients/required-fields';
import { flushRouteCommit, renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser } from '../mocks/api';

vi.mock('../../api/patients');
vi.mock('../../api/consent');
vi.mock('../../api/clinical-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/clinical-catalog')>()),
  patientOptions: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 100 })),
}));

const Where = () => {
  const location = useLocation();
  return <p>{`at ${location.pathname}${location.search}`}</p>;
};

/** 037 (MVP v1.33 §8 rule 21; reception note N13): *Register and check in* beside *Register and book*. */
describe('<AddPatient> — 037 Register and check in', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(patientsApi.duplicates).mockReset().mockResolvedValue([]);
    vi.mocked(patientsApi.create).mockReset().mockResolvedValue({ id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active' });
  });

  it('saves the patient and opens their page with the walk-in check-in', async () => {
    const user = userEvent.setup();
    renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new', extraRoutes: <Route path="/patients/:id" element={<Where />} /> });
    await user.type(screen.getByLabelText(/First Name/), 'Sara');
    await user.type(screen.getByLabelText(/Last Name/), 'Ali');
    await user.type(screen.getByLabelText(/^Phone/), '+966500000001');
    // A registration needs a date of birth and a gender (patient.validator.ts validateCreatePatient) before it leaves the form.
    fillRequiredPatientFields();
    await user.click(screen.getByRole('button', { name: 'Register and check in' }));
    await waitFor(() => expect(patientsApi.create).toHaveBeenCalled());
    await flushRouteCommit(() => screen.queryByText('at /patients/p1?walk_in=1') !== null);
    expect(await screen.findByText('at /patients/p1?walk_in=1')).toBeInTheDocument();
  });

  it('is not offered to a user who may not book', () => {
    const noBooking = { ...adminUser, permissions: adminUser.permissions.filter((p) => p !== 'appointments:create') };
    renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new', user: noBooking as typeof adminUser });
    expect(screen.queryByRole('button', { name: 'Register and check in' })).toBeNull();
  });
});
