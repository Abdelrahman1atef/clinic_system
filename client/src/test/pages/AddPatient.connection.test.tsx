import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import AddPatient from '../../pages/AddPatient';
import * as patientsApi from '../../api/patients';
import * as consentApi from '../../api/consent';
import { fillRequiredPatientFields } from '../patients/required-fields';
import { flushRouteCommit, renderPage } from '../render';
import { makeApiError } from '../mocks/api';

vi.mock('../../api/patients');
vi.mock('../../api/consent');
vi.mock('../../api/clinical-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/clinical-catalog')>()),
  patientOptions: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 100 })),
}));

/**
 * 026 (R28, D17, US8 FR-042): whatever the client error state — no connection, the service restarting, or rate
 * limited — a half-filled registration form keeps every typed value and stays on the page; only a successful
 * `create()` navigates away. `useFieldErrors` already behaves this way for any `ApiError` (it only ever sets a
 * banner, never touches the form's own state), so these are regression tests for the three new error states
 * `AddPatient.test.tsx` did not yet cover (it only exercised field-validation errors).
 */
describe('<AddPatient> — keeps the typed values through offline/restarting/rate-limited errors (US8)', () => {
  beforeEach(() => {
    vi.mocked(patientsApi.create).mockReset();
    vi.mocked(patientsApi.duplicates).mockReset().mockResolvedValue([]);
    vi.mocked(consentApi.update).mockReset();
  });

  it.each([
    ['no connection / the service restarting (502/503/504, or no response)', makeApiError(503, 'The service is temporarily unavailable — please try again shortly.')],
    ['rate limited (429)', makeApiError(429, 'Too many attempts — try again in 5 minutes')],
  ])('%s', async (_label, error) => {
    vi.mocked(patientsApi.create).mockRejectedValue(error);
    renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new' });

    await userEvent.type(screen.getByLabelText(/First Name/), 'Sara');
    await userEvent.type(screen.getByLabelText(/Last Name/), 'Ali');
    await userEvent.type(screen.getByLabelText(/^Phone/), '+966500000001');
    fillRequiredPatientFields();
    await userEvent.click(screen.getByRole('button', { name: 'Register Patient' }));

    expect(await screen.findByText(error.message)).toBeInTheDocument();
    // Still on the registration form — never navigated, never cleared.
    expect(screen.getByLabelText(/First Name/)).toHaveValue('Sara');
    expect(screen.getByLabelText(/Last Name/)).toHaveValue('Ali');
    expect(screen.getByLabelText(/^Phone/)).toHaveValue('+966500000001');
    expect(screen.getByRole('button', { name: 'Register Patient' })).toBeInTheDocument();
    expect(patientsApi.create).toHaveBeenCalledTimes(1);
  });

  it('a retry once the service recovers succeeds with the same typed values, with no second attempt lost', async () => {
    vi.mocked(patientsApi.create)
      .mockRejectedValueOnce(makeApiError(503, 'The service is temporarily unavailable — please try again shortly.'))
      .mockResolvedValueOnce({ id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active' });
    renderPage(<AddPatient />, {
      route: '/patients/new',
      path: '/patients/new',
      extraRoutes: <Route path="/patients/:id" element={<p>profile page</p>} />,
    });

    await userEvent.type(screen.getByLabelText(/First Name/), 'Sara');
    await userEvent.type(screen.getByLabelText(/Last Name/), 'Ali');
    await userEvent.type(screen.getByLabelText(/^Phone/), '+966500000001');
    fillRequiredPatientFields();
    await userEvent.click(screen.getByRole('button', { name: 'Register Patient' }));
    await screen.findByText('The service is temporarily unavailable — please try again shortly.');

    fillRequiredPatientFields();
    await userEvent.click(screen.getByRole('button', { name: 'Register Patient' }));
    await flushRouteCommit(() => screen.queryByText('profile page') !== null);
    expect(await screen.findByText('profile page')).toBeInTheDocument();
    await waitFor(() => expect(patientsApi.create).toHaveBeenCalledTimes(2));
    expect(patientsApi.create).toHaveBeenNthCalledWith(2, expect.objectContaining({ first_name: 'Sara', last_name: 'Ali', phone: '+966500000001' }));
  });
});
