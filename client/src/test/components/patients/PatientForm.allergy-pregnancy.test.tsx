import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import AddPatient from '../../../pages/AddPatient';
import EditPatient from '../../../pages/EditPatient';
import * as catalogApi from '../../../api/clinical-catalog';
import * as patientsApi from '../../../api/patients';
import { changedFields, toCreateInput, toFormValues } from '../../../components/patients/form-values';
import { addDays, localToday } from '../../../utils/date';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/patients');
vi.mock('../../../api/clinical-catalog');
vi.mock('../../../api/consent');
vi.mock('../../../api/coverage');
vi.mock('../../../api/insurance-companies');
vi.mock('../../../api/images', () => ({ fetchImage: vi.fn() }));

const stored: patientsApi.Patient = {
  id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', gender: 'female', status: 'active',
  allergies: [], allergy_status: 'none_known', pregnancy_status: null, pregnancy_status_on: null, pregnancy_due_on: null,
};

const renderAdd = () =>
  renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new', extraRoutes: <Route path="/patients/:id" element={<p>profile page</p>} /> });

/**
 * 053 phase 1b (MVP v1.51 §7, §28 RX21): *No known allergies* on an empty list, and a female patient's pregnancy or breastfeeding
 * flag with the day it was recorded and the due date — what the prescription checks read.
 */
describe('patient form — allergy status and pregnancy (053 phase 1b)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(catalogApi.patientOptions).mockReset().mockResolvedValue({ items: [], total: 0, page: 1, limit: 100 });
    vi.mocked(patientsApi.duplicates).mockReset().mockResolvedValue([]);
    vi.mocked(patientsApi.create).mockReset().mockResolvedValue({ ...stored, id: 'p2' });
    vi.mocked(patientsApi.get).mockReset().mockResolvedValue(stored);
    vi.mocked(patientsApi.update).mockReset().mockResolvedValue(stored);
  });

  it('registers "No known allergies" and a pregnant patient with her due date', async () => {
    const user = userEvent.setup();
    renderAdd();
    await user.type(screen.getByLabelText(/^First Name/), 'Sara');
    await user.type(screen.getByLabelText(/^Last Name/), 'Ali');
    await user.type(screen.getByLabelText(/^Phone/), '+966500000001');
    // A registration now needs the date of birth before it leaves the form; the gender is chosen below, where this test watches it.
    fireEvent.change(screen.getByLabelText(/Date of Birth/), { target: { value: '1990-05-01' } });
    await user.click(screen.getByRole('checkbox', { name: /No known allergies/ }));
    // The flag is offered for a female patient only.
    expect(screen.queryByTestId('pregnancy-fields')).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Female' }));
    await user.click(screen.getByRole('radio', { name: 'Pregnant' }));
    const due = addDays(localToday(), 120);
    fireEvent.change(screen.getByLabelText('Due date'), { target: { value: due } });
    expect(screen.getByLabelText(/^Recorded on/)).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Register Patient' }));
    await waitFor(() =>
      expect(patientsApi.create).toHaveBeenCalledWith(expect.objectContaining({ allergy_status: 'none_known', pregnancy_status: 'pregnant', pregnancy_due_on: due })),
    );
    // Left empty, the day it was recorded is the clinic's today (the server fills it).
    expect(vi.mocked(patientsApi.create).mock.calls[0][0].pregnancy_status_on).toBeUndefined();
  });

  it('offers bilingual clinic allergies and preserves commas in a selected value', async () => {
    const user = userEvent.setup();
    const item: catalogApi.CatalogItem<'allergy'> = {
      id: 'allergy-1', kind: 'allergy', code_system: 'local', code: null,
      name: 'Clinic, allergen', name_ar: 'مسبب حساسية', synonyms: [], dental_condition: null,
      tooth_status: null, is_system: false, is_active: true,
    };
    vi.mocked(catalogApi.patientOptions).mockImplementation(async (kind) => ({
      items: kind === 'allergy' ? [item] : [], total: kind === 'allergy' ? 1 : 0, page: 1, limit: 100,
    }));
    renderAdd();
    await user.type(screen.getByLabelText(/^First Name/), 'Sara');
    await user.type(screen.getByLabelText(/^Last Name/), 'Ali');
    await user.type(screen.getByLabelText(/^Phone/), '+966500000001');
    // A registration now needs the two fields the server has always required before it leaves the form.
    fireEvent.change(screen.getByLabelText(/Date of Birth/), { target: { value: '1990-05-01' } });
    await user.click(within(screen.getByRole('radiogroup', { name: 'Gender' })).getByRole('radio', { name: 'Female' }));
    await user.type(screen.getByLabelText(/^Allergies/), 'clinic');
    await user.click(await screen.findByText('Clinic, allergen / مسبب حساسية'));
    await user.click(screen.getByRole('button', { name: 'Register Patient' }));
    await waitFor(() => expect(patientsApi.create).toHaveBeenCalledWith(expect.objectContaining({
      allergies: ['Clinic, allergen / مسبب حساسية'],
    })));
  });

  it('drops the flag when the gender is not female, and no due date for breastfeeding', async () => {
    const user = userEvent.setup();
    renderAdd();
    await user.click(screen.getByRole('radio', { name: 'Female' }));
    await user.click(screen.getByRole('radio', { name: 'Breastfeeding' }));
    expect(screen.queryByLabelText('Due date')).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Male' }));
    expect(screen.queryByTestId('pregnancy-fields')).not.toBeInTheDocument();
  });

  it('shows the stored "No known allergies" and sends null when it is unticked', async () => {
    const user = userEvent.setup();
    renderPage(<EditPatient />, { route: '/patients/p1/edit', path: '/patients/:id/edit' });
    const box = await screen.findByRole('checkbox', { name: /No known allergies/ });
    expect(box).toBeChecked();
    await user.click(box);
    await user.click(screen.getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(patientsApi.update).toHaveBeenCalledWith('p1', { allergy_status: null }));
  });

  it('keeps the rules in the form values: none-known only with no allergy, the flag only for a female patient', () => {
    const values = toFormValues(stored);
    expect(values.allergy_status).toBe('none_known');
    expect(toCreateInput({ ...values, allergies: 'Penicillin' }, 'br1').allergy_status).toBeUndefined();
    expect(toCreateInput({ ...values, gender: 'male', pregnancy_status: 'pregnant' }, 'br1')).not.toHaveProperty('pregnancy_status');
    expect(toCreateInput({ ...values, pregnancy_status: 'breastfeeding', pregnancy_due_on: '2027-01-01' }, 'br1')).toMatchObject({ pregnancy_status: 'breastfeeding', pregnancy_due_on: undefined });
    expect(changedFields(values, { ...values, pregnancy_status: 'pregnant' })).toEqual({ pregnancy_status: 'pregnant' });
  });
});
