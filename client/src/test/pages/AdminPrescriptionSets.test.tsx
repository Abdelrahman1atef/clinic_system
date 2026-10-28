import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminPrescriptionSets from '../../pages/AdminPrescriptionSets';
import { prescriptionSetsApi } from '../../api/prescription-sets';
import { drugCatalogApi } from '../../api/drug-catalog';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser } from '../mocks/api';
import { amoxicillin, amoxicillinSuspension, prescriptionSet } from '../components/prescriptions/fixtures';

vi.mock('../../api/prescription-sets', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/prescription-sets')>();
  return { ...actual, prescriptionSetsApi: { forVisit: vi.fn(), manage: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() } };
});
vi.mock('../../api/drug-catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/drug-catalog')>();
  return { ...actual, drugCatalogApi: { search: vi.fn(), mostUsed: vi.fn(), list: vi.fn(), create: vi.fn(), update: vi.fn(), activate: vi.fn(), deactivate: vi.fn() } };
});

/** Owner and Admin keep the clinic's sets (MVP v1.51 §20 *Drug Catalog — Write*). */
const manager = { ...adminUser, permissions: [...adminUser.permissions, 'drug_catalog:write', 'prescriptions:read'] };

const starter = prescriptionSet();
const childSet = prescriptionSet({
  id: 'set2', name: 'Child — after extraction', name_ar: 'طفل — بعد الخلع', diagnosis_codes: [], seed_key: null, matches: false,
  items: [
    {
      position: 1, drug_catalog_item_id: null, drug_seed_key: 'dental:paracetamol-120-5-suspension', generic_name: 'Paracetamol', generic_name_ar: null, strength: '120 mg/5 mL',
      form: 'suspension', unavailable: 'inactive', dose: 7.5, dose_unit: 'ml', frequency: 'q6h', duration_days: 3, mg_per_kg: 15,
    },
  ],
});

const renderAdmin = () => renderPage(<AdminPrescriptionSets />, { route: '/admin/prescription-sets', path: '/admin/prescription-sets', user: manager });
const rowOf = (text: string) => screen.getByText(text).closest('tr') as HTMLElement;

/** 053 phase 1b (MVP v1.51 §28 RX18, US5): the clinic's prescription sets. */
describe('<AdminPrescriptionSets>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(prescriptionSetsApi.manage).mockReset().mockResolvedValue([starter, childSet]);
    vi.mocked(prescriptionSetsApi.create).mockReset().mockImplementation(async (input) => prescriptionSet({ id: 'set3', name: input.name ?? null }));
    vi.mocked(prescriptionSetsApi.update).mockReset().mockImplementation(async (id, input) => ({ ...starter, id, ...(input.is_active !== undefined ? { is_active: input.is_active } : {}) }));
    vi.mocked(prescriptionSetsApi.remove).mockReset().mockResolvedValue(undefined);
    vi.mocked(drugCatalogApi.mostUsed).mockReset().mockResolvedValue([amoxicillin, amoxicillinSuspension]);
    vi.mocked(drugCatalogApi.search).mockReset().mockResolvedValue([amoxicillin]);
  });

  it('lists the sets with their codes and drugs, marks the starter ones and a drug that is switched off, under the review notice', async () => {
    renderAdmin();
    expect(await screen.findByText('Dental abscess')).toBeInTheDocument();
    expect(within(rowOf('Dental abscess')).getByText('Starter')).toBeInTheDocument();
    expect(within(rowOf('Dental abscess')).getByText('K04.7')).toBeInTheDocument();
    expect(within(rowOf('Child — after extraction')).getByText('switched off')).toBeInTheDocument();
    expect(screen.getByText(/a draft until a clinician of the clinic reviews them/)).toBeInTheDocument();
  });

  it('adds a clinic set: name, codes (upper case, each once) and a drug with its usual regimen', async () => {
    renderAdmin();
    await userEvent.click(await screen.findByRole('button', { name: 'Add set' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/^Name/), 'Pericoronitis');
    await userEvent.type(within(dialog).getByLabelText(/^Diagnosis codes/), 'k05.2, K05.2');
    await userEvent.click(within(dialog).getByLabelText('Add a drug'));
    await userEvent.click(await within(dialog).findByRole('option', { name: /Amoxicillin 500 mg/ }));
    expect(within(dialog).getAllByTestId('set-line')).toHaveLength(1);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(prescriptionSetsApi.create).toHaveBeenCalledWith({
        scope: 'clinic', name: 'Pericoronitis', name_ar: null, diagnosis_codes: ['K05.2'],
        items: [{ drug_catalog_item_id: 'drug-amox', dose: 1, dose_unit: 'capsule', frequency: 'tid', duration_days: 5 }],
      }),
    );
    expect(await screen.findByText('Prescription set saved')).toBeInTheDocument();
  });

  it('keeps a starter drug by its seed key and the child\'s mg/kg when a set is edited', async () => {
    renderAdmin();
    await userEvent.click(within(await screen.findByText('Child — after extraction').then((el) => el.closest('tr') as HTMLElement)).getByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/^mg per kg a dose/)).toHaveValue(15);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(prescriptionSetsApi.update).toHaveBeenCalled());
    const [id, input] = vi.mocked(prescriptionSetsApi.update).mock.calls[0];
    expect(id).toBe('set2');
    expect(input.items).toEqual([{ drug_seed_key: 'dental:paracetamol-120-5-suspension', dose: 7.5, dose_unit: 'ml', frequency: 'q6h', duration_days: 3, mg_per_kg: 15 }]);
  });

  it('switches a set off and deletes another after asking', async () => {
    renderAdmin();
    await userEvent.click(within(await screen.findByText('Dental abscess').then((el) => el.closest('tr') as HTMLElement)).getByRole('button', { name: 'Switch off' }));
    expect(prescriptionSetsApi.update).toHaveBeenCalledWith('set1', { is_active: false });
    await waitFor(() => expect(within(rowOf('Dental abscess')).getByText('Switched off')).toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: 'Delete set Child — after extraction' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete the set' });
    expect(within(confirm).getByText(/Prescriptions already written from it are not changed/)).toBeInTheDocument();
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    expect(prescriptionSetsApi.remove).toHaveBeenCalledWith('set2');
    await waitFor(() => expect(screen.queryByText('Child — after extraction')).not.toBeInTheDocument());
  });
});
