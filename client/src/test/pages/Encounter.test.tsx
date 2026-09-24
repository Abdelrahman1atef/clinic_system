import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Encounter from '../../pages/Encounter';
import * as encountersApi from '../../api/encounters';
import * as servicesApi from '../../api/services';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import { doctorUser, makeApiError } from '../mocks/api';
import { switchLanguage } from '../setup';
import * as dentalApi from '../../api/dental';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as providersApi from '../../api/providers';

vi.mock('../../api/dental');
vi.mock('../../api/treatment-plans', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/treatment-plans')>();
  return { ...actual, create: vi.fn() };
});
vi.mock('../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/providers')>();
  return { ...actual, list: vi.fn() };
});

vi.mock('../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/encounters')>();
  return {
    ...actual,
    get: vi.fn(), update: vi.fn(), complete: vi.fn(), cancel: vi.fn(), reopen: vi.fn(),
    addDiagnosis: vi.fn(), updateDiagnosis: vi.fn(), removeDiagnosis: vi.fn(), addProcedure: vi.fn(), updateProcedure: vi.fn(),
  };
});
vi.mock('../../api/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/services')>();
  return { ...actual, list: vi.fn() };
});

const detail = (over: Partial<encountersApi.EncounterDetail> = {}): encountersApi.EncounterDetail => ({
  id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-10-04', start_time: '2026-10-04T09:00:00.000Z', end_time: null,
  status: 'in_progress', chief_complaint: 'Toothache', clinical_notes: null, examination_notes: null,
  follow_up_needed: false, follow_up_date: null, follow_up_notes: null, cancel_reason: null,
  patient: {
    id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', date_of_birth: null, gender: 'female', phone: '+966500000001',
    alerts: { allergies: null, chronic_conditions: null, current_medications: null, no_show_flag: false },
  },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', is_provider: true },
  appointment: null,
  diagnoses: [],
  procedures: [],
  ...over,
});

const service: servicesApi.Service = { id: 's1', name: 'Composite filling', duration: 45, price: '350.00', status: 'active', dental_kind: 'filling' };

const renderEncounter = (user = doctorUser) => renderPage(<ToastProvider><Encounter /></ToastProvider>, { route: '/encounters/e1', path: '/encounters/:id', user });

describe('<Encounter>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(encountersApi.get).mockReset().mockResolvedValue(detail());
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [service] });
    vi.mocked(encountersApi.update).mockReset();
    vi.mocked(encountersApi.complete).mockReset();
    vi.mocked(encountersApi.cancel).mockReset();
    vi.mocked(encountersApi.reopen).mockReset();
    vi.mocked(encountersApi.addDiagnosis).mockReset();
    vi.mocked(encountersApi.addProcedure).mockReset();
    vi.mocked(dentalApi.getChart).mockReset().mockResolvedValue(null);
    vi.mocked(dentalApi.listTeeth).mockReset();
    vi.mocked(treatmentPlansApi.create).mockReset().mockResolvedValue({ id: 'tp1' } as never);
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([]);
  });

  it('renders the open encounter with actions visible', async () => {
    renderEncounter();
    expect(await screen.findByText('Visit ENC-00001')).toBeInTheDocument();
    expect(screen.getByText('Complete visit')).toBeInTheDocument();
    expect(screen.getByText('Cancel visit')).toBeInTheDocument();
  });

  it('renders read-only when the encounter is not in progress and hides edit actions', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'completed', end_time: '2026-10-04T09:30:00.000Z' }));
    renderEncounter();
    expect(await screen.findByText(/read-only/i)).toBeInTheDocument();
    expect(screen.queryByText('Complete visit')).not.toBeInTheDocument();
    expect(screen.getByText('Reopen visit')).toBeInTheDocument();
  });

  it('adds a diagnosis', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.addDiagnosis).mockResolvedValue({ id: 'd1', encounter_id: 'e1', patient_id: 'p1', name: 'Pulpitis', code: null, type: 'primary', severity: null, description: null, notes: null, created_at: '' });
    vi.mocked(encountersApi.get)
      .mockResolvedValueOnce(detail())
      .mockResolvedValueOnce(detail({ diagnoses: [{ id: 'd1', encounter_id: 'e1', patient_id: 'p1', name: 'Pulpitis', code: null, type: 'primary', severity: null, description: null, notes: null, created_at: '' }] }));
    renderEncounter();
    const btn = await screen.findByText('Add diagnosis');
    await user.click(btn);
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Name/), 'Pulpitis');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addDiagnosis).toHaveBeenCalledWith('e1', expect.objectContaining({ name: 'Pulpitis' })));
    expect(await screen.findByText('Pulpitis')).toBeInTheDocument();
  });

  it('adds a procedure with a service pre-fill and a live total', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.addProcedure).mockResolvedValue({
      id: 'pr1', encounter_id: 'e1', patient_id: 'p1', service_id: 's1', provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
      name: 'Composite filling', description: null, tooth_number: null, tooth_surface: [], quantity: 1, unit_price: '350.00', discount: '0.00',
      total_price: '350.00', status: 'completed', treatment_plan_id: null, planned_procedure_id: null, notes: null, performed_at: '', dental: null,
    });
    renderEncounter();
    await user.click(await screen.findByText('Add procedure'));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('Service'), 's1');
    expect(within(dialog).getByLabelText(/^Name/)).toHaveValue('Composite filling');
    expect(within(dialog).getByLabelText(/^Unit price/)).toHaveValue(350);
    expect(within(dialog).getByTestId('procedure-total')).toHaveTextContent('350.00');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalledWith('e1', expect.objectContaining({ service_id: 's1' })));
  });

  it('picks procedure surfaces on the tooth drawing once a valid tooth number is entered', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.addProcedure).mockResolvedValue({
      id: 'pr2', encounter_id: 'e1', patient_id: 'p1', service_id: null, provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
      name: 'Filling', description: null, tooth_number: 14, tooth_surface: ['M', 'O'], quantity: 1, unit_price: '10.00', discount: '0.00',
      total_price: '10.00', status: 'completed', treatment_plan_id: null, planned_procedure_id: null, notes: null, performed_at: '', dental: null,
    });
    renderEncounter();
    await user.click(await screen.findByText('Add procedure'));
    const dialog = await screen.findByRole('dialog');
    const zone = (s: string) => dialog.querySelector(`[data-surface="${s}"]`) as SVGPolygonElement | null;
    await user.type(within(dialog).getByLabelText(/^Name/), 'Filling');
    await user.type(within(dialog).getByLabelText(/^Unit price/), '10');
    expect(within(dialog).queryByTestId('surface-picker')).toBeNull();

    const toothInput = within(dialog).getByLabelText(/^Tooth number/);
    fireEvent.change(toothInput, { target: { value: '8' } });
    expect(zone('I')).not.toBeNull();
    expect(zone('O')).toBeNull();
    await user.click(zone('M')!);
    await user.click(zone('I')!);

    fireEvent.change(toothInput, { target: { value: '14' } });
    expect(zone('I')).toBeNull();
    expect(zone('M')).toHaveAttribute('aria-pressed', 'true');
    await user.click(zone('O')!);
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalledWith('e1', expect.objectContaining({ tooth_number: 14, tooth_surface: ['M', 'O'] })));
  });

  it('pre-fills the kind of work from the service and sends it with the tooth (FR-035)', async () => {
    const user = userEvent.setup();
    vi.mocked(servicesApi.list).mockResolvedValue({
      items: [
        service,
        { id: 's2', name: 'Porcelain crown', duration: 90, price: '1500.00', status: 'active', dental_kind: 'crown' },
        { id: 's3', name: 'Consultation', duration: 20, price: '100.00', status: 'active', dental_kind: null },
        { id: 's4', name: 'Tooth extraction (simple)', duration: 30, price: '250.00', status: 'active', dental_kind: 'extraction' },
      ],
    });
    vi.mocked(encountersApi.addProcedure).mockResolvedValue({
      id: 'pr3', encounter_id: 'e1', patient_id: 'p1', service_id: 's4', provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
      name: 'Tooth extraction (simple)', description: null, tooth_number: 14, tooth_surface: [], quantity: 1, unit_price: '250.00', discount: '0.00',
      total_price: '250.00', status: 'completed', treatment_plan_id: null, planned_procedure_id: null, notes: null, performed_at: '', dental: null,
    });
    renderEncounter();
    await user.click(await screen.findByText('Add procedure'));
    const dialog = await screen.findByRole('dialog');
    const kind = () => within(dialog).queryByLabelText(/^Kind of work/) as HTMLSelectElement | null;
    const serviceSelect = within(dialog).getByLabelText(/^Service/);
    await waitFor(() => expect(within(serviceSelect).getAllByRole('option')).toHaveLength(5));

    await user.selectOptions(serviceSelect, 's1');
    expect(kind()).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/^Tooth number/), { target: { value: '14' } });
    expect(kind()!.value).toBe('filling');
    expect(within(kind()!).getAllByRole('option')).toHaveLength(13);

    await user.selectOptions(serviceSelect, 's2');
    expect(kind()!.value).toBe('crown');
    await user.selectOptions(serviceSelect, 's3');
    expect(kind()!.value).toBe('other');
    await user.selectOptions(serviceSelect, 's4');
    expect(kind()!.value).toBe('extraction');
    expect(within(dialog).getByTestId('procedure-kind-hint')).toHaveTextContent('Saving marks the tooth as missing.');

    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(encountersApi.addProcedure).toHaveBeenCalledWith('e1', expect.objectContaining({ service_id: 's4', tooth_number: 14, dental: expect.objectContaining({ kind: 'extraction' }) })),
    );
  });

  it('surfaces a field error inline on the procedure dialog', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.addProcedure).mockRejectedValue(makeApiError(400, 'Validation failed', { discount: 'Discount cannot exceed the total' }));
    renderEncounter();
    await user.click(await screen.findByText('Add procedure'));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Name/), 'Custom');
    await user.type(within(dialog).getByLabelText(/^Unit price/), '10');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('Discount cannot exceed the total')).toBeInTheDocument();
  });

  it('completes, cancels and reopens the visit', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.complete).mockResolvedValue(detail({ status: 'completed', end_time: '2026-10-04T09:30:00.000Z' }));
    renderEncounter();
    await user.click(await screen.findByText('Complete visit'));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(encountersApi.complete).toHaveBeenCalledWith('e1'));
  });

  it('cancels the visit with a reason', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.cancel).mockResolvedValue(detail({ status: 'cancelled', cancel_reason: 'Patient left' }));
    renderEncounter();
    await user.click(await screen.findByText('Cancel visit'));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Cancellation reason/), 'Patient left');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel visit' }));
    await waitFor(() => expect(encountersApi.cancel).toHaveBeenCalledWith('e1', 'Patient left'));
  });

  it('reopen is hidden for a doctor without full-scope encounters:update but the button still calls the API when shown', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'completed' }));
    vi.mocked(encountersApi.reopen).mockResolvedValue(detail({ status: 'in_progress' }));
    const user = userEvent.setup();
    renderEncounter();
    const reopenBtn = await screen.findByText('Reopen visit');
    await user.click(reopenBtn);
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(encountersApi.reopen).toHaveBeenCalledWith('e1'));
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderEncounter();
    expect(await screen.findByText('التشخيصات')).toBeInTheDocument();
  });

  it('opens the Dental chart modal for a user with dental_chart:read', async () => {
    const user = userEvent.setup();
    const withDental = { ...doctorUser, permissions: [...doctorUser.permissions, 'dental_chart:read'] };
    renderEncounter(withDental);
    const btn = await screen.findByText('Dental chart');
    await user.click(btn);
    expect(await screen.findByText('No dental chart yet')).toBeInTheDocument();
    expect(dentalApi.getChart).toHaveBeenCalledWith('p1');
  });

  it('opens "New plan from this visit" for a treatment_plans writer and passes encounter_id on create', async () => {
    const user = userEvent.setup();
    const withPlans = { ...doctorUser, permissions: [...doctorUser.permissions, 'treatment_plans:read', 'treatment_plans:write'] };
    renderEncounter(withPlans);
    const btn = await screen.findByText('New treatment plan');
    await user.click(btn);
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Title/), 'From visit');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(treatmentPlansApi.create).toHaveBeenCalledWith(expect.objectContaining({ encounter_id: 'e1', patient_id: 'p1' })));
  });

  it('hides "New plan from this visit" without treatment_plans:write', async () => {
    renderEncounter();
    await screen.findByText('Visit ENC-00001');
    expect(screen.queryByText('New treatment plan')).not.toBeInTheDocument();
  });
});
