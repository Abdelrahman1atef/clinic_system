import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import AddPatient from '../../../pages/AddPatient';
import * as patientsApi from '../../../api/patients';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/patients');
vi.mock('../../../api/consent');
vi.mock('../../../api/coverage');
vi.mock('../../../api/insurance-companies');
vi.mock('../../../api/clinical-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/clinical-catalog')>()),
  patientOptions: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 100 })),
}));
vi.mock('../../../api/images', () => ({ fetchImage: vi.fn() }));

/**
 * The asterisk on the label promises the field will be asked for. It is asked for here, on the field, in a sentence that names it —
 * not left to a round trip that comes back as "check the highlighted fields" over fields that say nothing.
 */
describe('patient form — the field says what is wrong', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(patientsApi.duplicates).mockReset().mockResolvedValue([]);
    vi.mocked(patientsApi.create).mockReset().mockResolvedValue({} as never);
  });

  it('names each empty required field under it, sends nothing, and shows no summary banner', async () => {
    const user = userEvent.setup();
    renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new', extraRoutes: <Route path="/patients/:id" element={<p>profile</p>} /> });

    await user.click(screen.getByRole('button', { name: 'Register Patient' }));

    expect(await screen.findByText('First Name is required.')).toBeInTheDocument();
    expect(screen.getByText('Last Name is required.')).toBeInTheDocument();
    expect(screen.getByText('Phone is required.')).toBeInTheDocument();
    expect(screen.getByText('Date of Birth is required.')).toBeInTheDocument();
    // A choice is asked for as a choice, not as a missing value.
    expect(screen.getByText('Choose Gender.')).toBeInTheDocument();
    expect(screen.queryByText('Please correct the highlighted fields.')).not.toBeInTheDocument();
    expect(patientsApi.create).not.toHaveBeenCalled();

    // Typing into a field clears that field's message and leaves the others standing.
    await user.type(screen.getByLabelText(/^First Name/), 'Sara');
    expect(screen.queryByText('First Name is required.')).not.toBeInTheDocument();
    expect(screen.getByText('Last Name is required.')).toBeInTheDocument();
  });
});
