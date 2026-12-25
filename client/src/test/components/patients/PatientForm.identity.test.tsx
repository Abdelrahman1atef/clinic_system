import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import AddPatient from '../../../pages/AddPatient';
import EditPatient from '../../../pages/EditPatient';
import * as patientsApi from '../../../api/patients';
import { EMPTY_PATIENT_FORM, toFormValues } from '../../../components/patients/form-values';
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

const stored: patientsApi.Patient = {
  id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', first_name_ar: 'سارة', last_name_ar: 'علي', phone: '+966500000001',
  national_id: '2100000001', national_id_type: 'iqama', status: 'active',
};

/**
 * 037 (MVP v1.33 §7 rule 13; reception note N12, owner decision D3): the form carries the names as on the documents (Arabic and
 * English, never translated), the ID number and its type.
 */
describe('patient form — identity as on the documents', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(patientsApi.duplicates).mockReset().mockResolvedValue([]);
    vi.mocked(patientsApi.create).mockReset().mockResolvedValue({ ...stored, id: 'p2' });
    vi.mocked(patientsApi.get).mockReset().mockResolvedValue(stored);
    vi.mocked(patientsApi.update).mockReset().mockResolvedValue(stored);
  });

  it('registers the Arabic names, the ID number and its type as typed', async () => {
    const user = userEvent.setup();
    renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new', extraRoutes: <Route path="/patients/:id" element={<p>profile</p>} /> });
    await user.type(screen.getByLabelText(/^First Name/), 'Sara');
    await user.type(screen.getByLabelText(/^Last Name/), 'Ali');
    await user.type(screen.getByLabelText(/^Phone/), '+966500000001');
    // A registration now needs the two fields the server has always required before it leaves the form.
    fireEvent.change(screen.getByLabelText(/Date of Birth/), { target: { value: '1990-05-01' } });
    await user.click(within(screen.getByRole('radiogroup', { name: 'Gender' })).getByRole('radio', { name: 'Female' }));
    await user.type(screen.getByLabelText('First name (Arabic)'), 'سارة');
    await user.type(screen.getByLabelText('Last name (Arabic)'), 'علي');
    await user.type(screen.getByLabelText('ID number'), '2100000001');
    await user.selectOptions(screen.getByRole('combobox', { name: 'ID type' }), 'iqama');
    expect(screen.getByText(/never translated/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Register Patient' }));
    await waitFor(() =>
      expect(patientsApi.create).toHaveBeenCalledWith(
        expect.objectContaining({ first_name: 'Sara', first_name_ar: 'سارة', last_name_ar: 'علي', national_id: '2100000001', national_id_type: 'iqama' })
      )
    );
  });

  it('shows the stored identity on the edit form and sends a changed type', async () => {
    const user = userEvent.setup();
    renderPage(<EditPatient />, { route: '/patients/p1/edit', path: '/patients/:id/edit' });
    expect(await screen.findByLabelText('ID number')).toHaveValue('2100000001');
    expect(screen.getByRole('combobox', { name: 'ID type' })).toHaveValue('iqama');
    expect(screen.getByLabelText('First name (Arabic)')).toHaveValue('سارة');
    await user.selectOptions(screen.getByRole('combobox', { name: 'ID type' }), 'passport');
    await user.click(screen.getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(patientsApi.update).toHaveBeenCalledWith('p1', { national_id_type: 'passport' }));
  });

  it('round-trips the identity through the form values', () => {
    const values = toFormValues(stored);
    expect(values).toMatchObject({ first_name_ar: 'سارة', last_name_ar: 'علي', national_id: '2100000001', national_id_type: 'iqama' });
    expect(EMPTY_PATIENT_FORM).toMatchObject({ first_name_ar: '', middle_name_ar: '', last_name_ar: '', national_id: '', national_id_type: '' });
  });
});
