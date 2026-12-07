import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProcedureDialog from '../../../components/encounters/ProcedureDialog';
import * as encountersApi from '../../../api/encounters';
import * as dentalApi from '../../../api/dental';
import * as servicesApi from '../../../api/services';
import * as treatmentPlansApi from '../../../api/treatment-plans';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';

vi.mock('../../../api/dental');
vi.mock('../../../api/clinical-catalog');
vi.mock('../../../api/encounters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/encounters')>()),
  addProcedure: vi.fn(),
  updateProcedure: vi.fn(),
  addDiagnosis: vi.fn(),
}));
vi.mock('../../../api/services', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/services')>()), list: vi.fn() }));
vi.mock('../../../api/treatment-plans', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/treatment-plans')>()), listForPatient: vi.fn() }));

const user = { ...adminUser, preferences: { tooth_label_mode: 'universal' } as Record<string, unknown> };

const dx = (id: string, teeth: number[]): encountersApi.Diagnosis => ({
  id, encounter_id: 'e1', patient_id: 'p1', kind: 'diagnosis', name: `Diagnosis ${id}`, name_ar: null, code: null, type: 'primary', certainty: 'confirmed',
  catalog_item_id: null, catalog_item: null, tooth_numbers: teeth, severity: null, description: null, notes: null, created_at: '',
});

const recorded = (over: Partial<encountersApi.Procedure> = {}): encountersApi.Procedure => ({
  id: 'pr1', encounter_id: 'e1', patient_id: 'p1', service_id: null, provider: { id: 'u1', first_name: 'A', last_name: 'B' }, name: 'Filling', description: null,
  tooth_number: 14, tooth_surface: [], quantity: 1, unit_price: '100.00', discount: '0.00', total_price: '100.00', status: 'completed', treatment_plan_id: null,
  planned_procedure_id: null, notes: null, performed_at: '', dental: null, diagnosis_id: 'd1', diagnosis: { id: 'd1', code: null, name: 'Diagnosis d1', name_ar: null, encounter_id: 'e1' },
  ...over,
});

const open = (props: Partial<Parameters<typeof ProcedureDialog>[0]> = {}) =>
  renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={null} onClose={() => {}} onSaved={() => {}} {...props} />, { user });

const quantity = () => screen.getByLabelText(/^Quantity/) as HTMLInputElement;

beforeEach(() => {
  vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
  vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
  vi.mocked(dentalApi.getChart).mockReset().mockResolvedValue(null);
  vi.mocked(encountersApi.addProcedure).mockReset().mockImplementation(async (_id, input) => recorded({ id: `new-${input.tooth_number}`, tooth_number: input.tooth_number ?? null }));
  vi.mocked(encountersApi.updateProcedure).mockReset().mockImplementation(async () => recorded());
});

/** 051 (MVP v1.49 §9 rules 26–27; spec FR-014, FR-015): the service form's diagnosis link and its quantity per tooth. */
describe('ProcedureDialog — diagnosis link (051)', () => {
  it('pre-picks the diagnosis of the chosen tooth and sends it with the service', async () => {
    const u = userEvent.setup();
    const onSaved = vi.fn();
    open({ diagnoses: [dx('d1', [3]), dx('d2', [14])], onSaved });
    await u.type(await screen.findByLabelText(/^Name/), 'Filling');
    await u.type(screen.getByLabelText(/^Unit price/), '100');
    await u.type(screen.getByLabelText(/^Tooth numbers/), '14');
    expect(screen.getByLabelText(/^For diagnosis/)).toHaveValue('d2');
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalledWith('e1', expect.objectContaining({ tooth_number: 14, quantity: 1, diagnosis_id: 'd2' })));
  });

  it('keeps the user’s own choice when the tooth changes afterwards', async () => {
    const u = userEvent.setup();
    open({ diagnoses: [dx('d1', [3]), dx('d2', [14])] });
    await u.type(await screen.findByLabelText(/^Tooth numbers/), '3');
    expect(screen.getByLabelText(/^For diagnosis/)).toHaveValue('d1');
    await u.selectOptions(screen.getByLabelText(/^For diagnosis/), 'd2');
    // Tooth 30 matches neither: left alone, the form would clear the guess — the user's choice stays.
    await u.clear(screen.getByLabelText(/^Tooth numbers/));
    await u.type(screen.getByLabelText(/^Tooth numbers/), '30');
    expect(screen.getByLabelText(/^For diagnosis/)).toHaveValue('d2');
  });

  it('refuses a new service without a diagnosis while the clinic requires one, before any request', async () => {
    const u = userEvent.setup();
    open({ diagnoses: [dx('d1', []), dx('d2', [])], diagnosisRequired: true });
    await u.type(await screen.findByLabelText(/^Name/), 'Scaling');
    await u.type(screen.getByLabelText(/^Unit price/), '100');
    expect(screen.getByLabelText(/^For diagnosis/)).toHaveValue('');
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('Choose the diagnosis this service treats — the clinic links every service to one.')).toBeInTheDocument();
    expect(encountersApi.addProcedure).not.toHaveBeenCalled();
    await u.selectOptions(screen.getByLabelText(/^For diagnosis/), 'd2');
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalledWith('e1', expect.objectContaining({ diagnosis_id: 'd2' })));
  });

  it('sends no link when none is chosen and the clinic does not require one', async () => {
    const u = userEvent.setup();
    open({ diagnoses: [dx('d1', []), dx('d2', [])] });
    await u.type(await screen.findByLabelText(/^Name/), 'Scaling');
    await u.type(screen.getByLabelText(/^Unit price/), '100');
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalled());
    expect(vi.mocked(encountersApi.addProcedure).mock.calls[0][1]).not.toHaveProperty('diagnosis_id');
  });

  it('an edit sends the link only when it changed', async () => {
    const u = userEvent.setup();
    const { unmount } = open({ procedure: recorded(), diagnoses: [dx('d1', [14]), dx('d2', [])] });
    await u.click(await screen.findByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.updateProcedure).toHaveBeenCalled());
    expect(vi.mocked(encountersApi.updateProcedure).mock.calls[0][1]).not.toHaveProperty('diagnosis_id');
    unmount();

    vi.mocked(encountersApi.updateProcedure).mockClear();
    open({ procedure: recorded(), diagnoses: [dx('d1', [14]), dx('d2', [])] });
    await u.selectOptions(await screen.findByLabelText(/^For diagnosis/), 'd2');
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.updateProcedure).toHaveBeenCalledWith('pr1', expect.objectContaining({ diagnosis_id: 'd2' })));
  });
});

describe('ProcedureDialog — quantity follows the teeth (051, §9 rule 27)', () => {
  it('reads "N (one per tooth)" for teeth, saving quantity 1 per tooth', async () => {
    const u = userEvent.setup();
    open();
    await u.type(await screen.findByLabelText(/^Name/), 'Filling');
    await u.type(screen.getByLabelText(/^Unit price/), '100');
    await u.type(screen.getByLabelText(/^Tooth numbers/), '3, 14, 30');
    expect(quantity()).toHaveValue('3 (one per tooth)');
    expect(quantity()).toHaveAttribute('readonly');
    expect(screen.getByTestId('procedure-total')).toHaveTextContent('300.00 (3 × 100.00)');
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalledTimes(3));
    expect(vi.mocked(encountersApi.addProcedure).mock.calls.map(([, input]) => input.quantity)).toEqual([1, 1, 1]);
  });

  it('keeps a free quantity without a tooth', async () => {
    const u = userEvent.setup();
    open();
    await u.type(await screen.findByLabelText(/^Name/), 'Fluoride varnish');
    await u.type(screen.getByLabelText(/^Unit price/), '50');
    fireEvent.change(quantity(), { target: { value: '2' } });
    expect(quantity()).toHaveValue(2);
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalledWith('e1', expect.objectContaining({ quantity: 2, tooth_number: null })));
  });

  it('keeps the box of a row recorded before v1.49 with a tooth and a quantity above 1', async () => {
    open({ procedure: recorded({ quantity: 2, total_price: '200.00' }) });
    await waitFor(() => expect(quantity()).toHaveValue(2));
    expect(quantity()).not.toHaveAttribute('readonly');
  });
});

describe('ProcedureDialog — service search', () => {
  it('finds a service by code or name and shows the catalogue code in the visit picker', async () => {
    const u = userEvent.setup();
    vi.mocked(servicesApi.list).mockResolvedValue({
      items: [
        { id: 's1', name: 'Panoramic Radiograph', name_ar: 'أشعة بانورامية', code: null, catalogue_code: 'DENT-5', default_price: '275.00', duration: 15, status: 'active', dental_kind: null },
        { id: 's2', name: 'Simple Prophylaxis', name_ar: 'تنظيف الأسنان', code: 'DENT-9', default_price: '200.00', duration: 30, status: 'active', dental_kind: null },
      ],
    });
    open();

    const search = await screen.findByRole('combobox', { name: 'Service' });
    await u.click(search);
    await waitFor(() => expect(screen.getByRole('option', { name: /DENT-5.*Panoramic Radiograph/ })).toBeInTheDocument());
    expect(screen.getByRole('option', { name: /DENT-9.*Simple Prophylaxis/ })).toBeInTheDocument();
    await u.type(search, 'DENT-5');
    await waitFor(() => expect(screen.getByRole('option', { name: /DENT-5.*Panoramic Radiograph/ })).toBeInTheDocument());
    expect(screen.queryByRole('option', { name: /DENT-9.*Simple Prophylaxis/ })).toBeNull();
    await u.click(screen.getByRole('option', { name: /DENT-5.*Panoramic Radiograph/ }));
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Panoramic Radiograph');
    expect(screen.getByLabelText(/^Unit price/)).toHaveValue(275);

    await u.clear(search);
    await u.click(search);
    await u.type(search, 'تنظيف الأسنان');
    await waitFor(() => expect(screen.getByRole('option', { name: /DENT-9.*Simple Prophylaxis/ })).toBeInTheDocument());
    expect(screen.queryByRole('option', { name: /DENT-5.*Panoramic Radiograph/ })).toBeNull();
  });
});
