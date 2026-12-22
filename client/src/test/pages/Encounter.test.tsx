import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import Encounter from '../../pages/Encounter';
import * as encountersApi from '../../api/encounters';
import * as servicesApi from '../../api/services';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import { useAuth } from '../../context/AuthContext';
import { addDays, addMonths, localToday } from '../../utils/date';
import { adminUser, assistantUser, doctorUser, makeApiError, ownerNonProvider } from '../mocks/api';
import { switchLanguage } from '../setup';
import * as dentalApi from '../../api/dental';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as providersApi from '../../api/providers';
import * as documentsApi from '../../api/documents';
import * as catalogApi from '../../api/clinical-catalog';
import * as perioApi from '../../api/perio';
import { intakeApi } from '../../api/intake';
import { intake as intakeFixture, partialIntake } from '../components/intake/fixtures';

vi.mock('../../api/dental');
// 064: the visit's cards read the patient (photo) and the coverage with Patients Read - answered here so no test reaches the network.
vi.mock('../../api/patients', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/patients')>()), get: vi.fn(async () => ({ id: 'p1', photo_url: null }) as never), appointments: vi.fn(async () => ({ items: [], total: 0, skip: 0, take: 20 })) }));
vi.mock('../../api/coverage', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/coverage')>()), get: vi.fn(async () => null) }));
vi.mock('../../api/perio', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/perio')>();
  return { ...actual, create: vi.fn(), list: vi.fn() };
});
vi.mock('../../api/clinical-catalog');
vi.mock('../../api/documents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/documents')>();
  return { ...actual, list: vi.fn(), get: vi.fn(), fetchFile: vi.fn(), toothCounts: vi.fn() };
});
vi.mock('../../api/treatment-plans', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/treatment-plans')>();
  return { ...actual, create: vi.fn(), listForPatient: vi.fn(), addPhase: vi.fn() };
});
vi.mock('../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/providers')>();
  return { ...actual, list: vi.fn() };
});

vi.mock('../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/encounters')>();
  return {
    ...actual, list: vi.fn(async () => ({ items: [], total: 0, skip: 0, take: 20 })),
    get: vi.fn(), update: vi.fn(), complete: vi.fn(), cancel: vi.fn(), reopen: vi.fn(),
    addDiagnosis: vi.fn(), updateDiagnosis: vi.fn(), removeDiagnosis: vi.fn(), addProcedure: vi.fn(), updateProcedure: vi.fn(),
    setCase: vi.fn(), setTreatmentPlan: vi.fn(),
    // 021 US8: the chart's suggestions are read on an open visit with the chart grant.
    findingSuggestions: vi.fn(async () => []),
  };
});
vi.mock('../../api/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/services')>();
  return { ...actual, list: vi.fn() };
});
// 020: the Complaint step loads the visit's intake.
vi.mock('../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/intake')>();
  const fns = { getForAppointment: vi.fn(), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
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

/** A finding as the API returns it (a diagnosis unless overridden). */
export const finding = (over: Partial<encountersApi.Diagnosis> = {}): encountersApi.Diagnosis => ({
  id: 'd1', encounter_id: 'e1', patient_id: 'p1', kind: 'diagnosis', name: 'Pulpitis', name_ar: null, code: null, type: 'primary', certainty: 'confirmed',
  catalog_item_id: null, catalog_item: null, tooth_numbers: [], severity: null, description: null, notes: null, created_at: '', ...over,
});

const service: servicesApi.Service = { id: 's1', name: 'Composite filling', duration: 45, default_price: '350.00', status: 'active', dental_kind: 'filling' };

/** 018: the visit repeats its content in *Summary* — look inside one step's section (call after the page has loaded). */
const step = (id: string) => within(document.getElementById(`step-${id}`) as HTMLElement);
/** The sticky header (title, actions and the step bar). */
const header = () => within(screen.getByTestId('visit-header'));
/** Reception walk 2026-10-19: the section buttons under the patient and visit cards. */
const panelBar = () => within(screen.getByTestId('step-bar'));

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
    vi.mocked(catalogApi.mostUsed).mockReset().mockResolvedValue([]);
    vi.mocked(catalogApi.search).mockReset().mockResolvedValue([]);
    vi.mocked(dentalApi.getChart).mockReset().mockResolvedValue(null);
    vi.mocked(dentalApi.listTeeth).mockReset();
    vi.mocked(treatmentPlansApi.create).mockReset().mockResolvedValue({ id: 'tp1' } as never);
    vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [] } as never);
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(documentsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(documentsApi.toothCounts).mockReset().mockResolvedValue({});
    vi.mocked(intakeApi.getForEncounter).mockReset().mockResolvedValue(null);
    vi.mocked(intakeApi.saveForEncounter).mockReset();
    // 021: the Chart step's periodontal card reads the patient's exams.
    vi.mocked(perioApi.list).mockReset().mockResolvedValue([]);
  });

  it('renders the open encounter with actions visible', async () => {
    renderEncounter();
    expect(await screen.findByText('Visit ENC-00001')).toBeInTheDocument();
    expect(header().getByRole('button', { name: 'Close visit' })).toBeInTheDocument();
    expect(screen.getByText('Cancel visit')).toBeInTheDocument();
  });

  it('shows reception admission reason while the doctor works in the visit', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ appointment: {
      id: 'apt1', appointment_number: 'APT-1', status: 'in_progress', date: '2026-10-04', start_time: '09:00',
      unpaid_admission_reason: 'Patient will pay tomorrow',
    } }));
    renderEncounter();
    expect(await screen.findByText('Admitted before consultation payment. Reception reason: Patient will pay tomorrow')).toBeInTheDocument();
  });

  it('hides the documents upload action on a cancelled visit', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'cancelled' }));
    renderEncounter();
    await screen.findByText('Visit ENC-00001');
    await waitFor(() => expect(documentsApi.list).toHaveBeenCalled());
    const documentsCard = screen.getByRole('heading', { name: 'Documents' }).closest('section') ?? document.body;
    expect(within(documentsCard as HTMLElement).queryByText('Upload')).toBeNull();
  });

  it('renders read-only when the encounter is not in progress and hides edit actions', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'completed', end_time: '2026-10-04T09:30:00.000Z' }));
    renderEncounter();
    expect(await screen.findByText(/read-only/i)).toBeInTheDocument();
    expect(screen.queryByText('Close visit')).not.toBeInTheDocument();
    // 059 (§9 rule 25): the visit's own doctor (u2) may reopen it — the action is offered.
    expect(screen.getByText('Reopen visit')).toBeInTheDocument();
  });

  const openFindingManager = async (title: string) => {
    const heading = await screen.findByRole('heading', { name: title, level: 2 });
    const card = heading.closest('[data-section="findings"]') as HTMLElement;
    await userEvent.click(within(card).getByRole('button', { name: /^(Manage|Add)$/ }));
    return within(await screen.findByRole('dialog', { name: title }));
  };

  /** Types `text` in the findings search and takes the free-text option — opens the finding dialog. */
  const openFreeText = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
    const manager = await openFindingManager('Diagnosis');
    const search = manager.getByRole('combobox', { name: 'Search diagnoses' });
    await user.click(search);
    await user.type(search, text);
    await user.click(await screen.findByRole('option', { name: 'Add "' + text + '" as free text' }));
    const dialogs = await screen.findAllByRole('dialog');
    return dialogs[dialogs.length - 1];
  };

  it('adds a diagnosis from the free-text option of the findings search', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.addDiagnosis).mockResolvedValue(finding());
    renderEncounter();
    const dialog = await openFreeText(user, 'Pulpitis');
    expect(within(dialog).getByLabelText(/^Name \(English\)/)).toHaveValue('Pulpitis');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    // 014 S009-3: the visit had no diagnosis, so the first one is Primary without a click.
    await waitFor(() => expect(encountersApi.addDiagnosis).toHaveBeenCalledWith('e1', expect.objectContaining({ kind: 'diagnosis', name: 'Pulpitis', type: 'primary', certainty: 'confirmed' })));
    expect(await step('diagnosis').findByText('Pulpitis')).toBeInTheDocument();
  });

  it('starts the next diagnosis as Secondary once a primary exists (014 S009-3)', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ diagnoses: [finding()] }));
    renderEncounter();
    const dialog = await openFreeText(user, 'Caries');
    expect(within(dialog).getByRole('radio', { name: 'Secondary' })).toHaveAttribute('aria-checked', 'true');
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
    const servicePicker = within(dialog).getByRole('combobox', { name: 'Service' });
    await user.type(servicePicker, 'Composite');
    await user.click(await screen.findByRole('option', { name: /Composite filling/ }));
    expect(within(dialog).getByLabelText(/^Name/)).toHaveValue('Composite filling');
    expect(within(dialog).getByRole('spinbutton', { name: 'Unit price' })).toHaveValue(350);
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
    await user.type(within(dialog).getByRole('spinbutton', { name: 'Unit price' }), '10');
    expect(within(dialog).queryByTestId('surface-picker')).toBeNull();

    const toothInput = within(dialog).getByLabelText(/^Tooth number/, { selector: 'input' });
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
        { id: 's2', name: 'Porcelain crown', duration: 90, default_price: '1500.00', status: 'active', dental_kind: 'crown' },
        { id: 's3', name: 'Consultation', duration: 20, default_price: '100.00', status: 'active', dental_kind: null },
        { id: 's4', name: 'Tooth extraction (simple)', duration: 30, default_price: '250.00', status: 'active', dental_kind: 'extraction' },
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
    const serviceSelect = within(dialog).getByRole('combobox', { name: 'Service' });
    const chooseService = async (name: string) => {
      await user.clear(serviceSelect);
      await user.type(serviceSelect, name);
      await user.click(await screen.findByRole('option', { name: new RegExp(name) }));
    };

    await chooseService('Composite filling');
    expect(kind()).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/^Tooth number/, { selector: 'input' }), { target: { value: '14' } });
    expect(kind()!.value).toBe('filling');
    // 021 US6: the 24 kinds of MVP v1.16 (no chart here, so no tooth state narrows them).
    expect(within(kind()!).getAllByRole('option')).toHaveLength(24);

    await chooseService('Porcelain crown');
    expect(kind()!.value).toBe('crown');
    await chooseService('Consultation');
    expect(kind()!.value).toBe('other');
    await chooseService('Tooth extraction');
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
    await user.type(within(dialog).getByRole('spinbutton', { name: 'Unit price' }), '10');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('Discount cannot exceed the total')).toBeInTheDocument();
  });

  it('completes, cancels and reopens the visit', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.complete).mockResolvedValue(detail({ status: 'completed', end_time: '2026-10-04T09:30:00.000Z' }));
    renderEncounter();
    await screen.findByText('Visit ENC-00001');
    await user.click(header().getByRole('button', { name: 'Close visit' }));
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

  it('reopen: the own doctor of the visit and a full-scope admin see it, another doctor does not (059)', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'completed' }));
    vi.mocked(encountersApi.reopen).mockResolvedValue(detail({ status: 'in_progress' }));
    const user = userEvent.setup();
    renderEncounter(); // doctorUser u2 = the visit's provider
    expect(await screen.findByText('Reopen visit')).toBeInTheDocument();
    cleanup();
    renderEncounter({ ...doctorUser, id: 'u9' });
    await screen.findByText('Visit ENC-00001');
    expect(screen.queryByText('Reopen visit')).toBeNull();
    cleanup();
    renderEncounter(adminUser);
    const reopenBtn = await screen.findByText('Reopen visit');
    await user.click(reopenBtn);
    // Audit T2-4 (D21): Confirm stays disabled until a reason of 3-300 characters is typed.
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();
    await user.type(screen.getByLabelText(/Why is it being reopened/), 'Forgot the second filling');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(encountersApi.reopen).toHaveBeenCalledWith('e1', 'Forgot the second filling'));
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderEncounter();
    expect(await screen.findByText('الأعراض والعلامات')).toBeInTheDocument();
  });

  it('renders the chart inline in the Chart step, with no dialog (018 FR-007)', async () => {
    const withDental = { ...doctorUser, permissions: [...doctorUser.permissions, 'dental_chart:read'] };
    renderEncounter(withDental);
    await screen.findByText('Visit ENC-00001');
    expect(await step('chart').findByText('No dental chart yet')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(dentalApi.getChart).toHaveBeenCalledWith('p1');
  });

  it('Treat on a caries condition opens the procedure dialog for that tooth, surface, kind and condition (S010-3)', async () => {
    const user = userEvent.setup();
    const { adultTeeth, conditionFor } = await import('../components/dental/fixtures');
    const withDental = { ...doctorUser, permissions: [...doctorUser.permissions, 'dental_chart:read', 'dental_chart:write'] };
    const caries = conditionFor({ id: 'c-caries', tooth_record_id: 't14', condition: 'caries', surfaces: ['O'], status: 'active' });
    const teeth = adultTeeth({ 14: { conditions: [caries] } });
    vi.mocked(dentalApi.getChart).mockResolvedValue({ id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '', created_at: '' });
    vi.mocked(dentalApi.listTeeth).mockResolvedValue(teeth);
    vi.mocked(dentalApi.toothProcedures).mockResolvedValue([]);
    vi.mocked(encountersApi.addProcedure).mockResolvedValue({ id: 'pr1', name: 'Composite filling', status: 'completed', quantity: 1, unit_price: '350.00', discount: '0.00', total_price: '350.00', tooth_number: 14, tooth_surface: ['O'] } as never);

    renderEncounter(withDental);
    await screen.findByText('Visit ENC-00001');
    await screen.findByTestId('odontogram');
    await user.click(document.querySelector('g[data-tooth-number="14"]') as unknown as Element);
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Treat' }));

    const dialog = await screen.findByRole('dialog', { name: 'Add procedure' });
    await waitFor(() => expect(within(dialog).getByLabelText(/^Tooth number/, { selector: 'input' })).toHaveValue('14'));
    expect(dialog.querySelector('[data-surface="O"]')).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).getByLabelText('Kind of work')).toHaveValue('filling');
    const resolves = await within(dialog).findByRole('checkbox', { name: /Caries/ });
    expect(resolves).toBeChecked();

    await user.type(within(dialog).getByLabelText(/^Name/), 'Composite filling');
    await user.type(within(dialog).getByRole('spinbutton', { name: 'Unit price' }), '350');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(encountersApi.addProcedure).toHaveBeenCalledWith(
        'e1',
        expect.objectContaining({ tooth_number: 14, tooth_surface: ['O'], dental: expect.objectContaining({ kind: 'filling', resolves_condition_ids: ['c-caries'] }) }),
      ),
    );
    // 018 FR-009: the chart reloads in place — the tooth stays selected — and Chart and Procedures tick.
    // Initial load, the procedure dialog's own read, then the in-place refresh after the save.
    await waitFor(() => expect(vi.mocked(dentalApi.listTeeth).mock.calls.length).toBeGreaterThanOrEqual(3));
    expect(screen.getByText('Tooth 14')).toBeInTheDocument();
    await waitFor(() => expect(panelBar().getByRole('button', { name: /Dental chart/ })).toHaveAttribute('data-done', 'true'));
    expect(panelBar().getByRole('button', { name: /Services/ })).toHaveAttribute('data-done', 'true');
  });

  it('does not offer Treat without dental_chart:write', async () => {
    const user = userEvent.setup();
    const { adultTeeth, conditionFor } = await import('../components/dental/fixtures');
    const readOnly = { ...doctorUser, permissions: [...doctorUser.permissions, 'dental_chart:read'] };
    vi.mocked(dentalApi.getChart).mockResolvedValue({ id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '', created_at: '' });
    vi.mocked(dentalApi.listTeeth).mockResolvedValue(adultTeeth({ 14: { conditions: [conditionFor({ id: 'c1', condition: 'caries' })] } }));
    vi.mocked(dentalApi.toothProcedures).mockResolvedValue([]);
    renderEncounter(readOnly);
    await screen.findByTestId('odontogram');
    await user.click(document.querySelector('g[data-tooth-number="14"]') as unknown as Element);
    await screen.findByText('Tooth 14');
    expect(screen.queryByRole('button', { name: 'Treat' })).not.toBeInTheDocument();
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

  // ---- treatment-plan link picker (011 US3, T042) ----------------------------------------------

  const linkablePlan = (): treatmentPlansApi.LinkablePlan =>
    ({
      id: 'tp1', plan_number: 'TP-00001', title: 'Plan', status: 'accepted',
      patient: { id: 'p1', first_name: 'Sara', last_name: 'Ali', patient_number: 'P-00001' },
      provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
      progress: { completed: 0, total: 1 }, created_at: '', presented_at: null, accepted_at: null,
      completed_at: null, cancelled_at: null, amends_plan_id: null,
      total_estimated: '350.00', total_discount: '0.00', total_final: '350.00',
      open_items: [{
        id: 'item1', treatment_phase_id: 'ph1', service_id: 's1', service: { id: 's1', name: 'Composite filling' },
        provider_id: null, provider: null, tooth_number: 14, tooth_surfaces: ['M', 'O'], dental_kind: 'filling',
        name: 'Composite filling', estimated_price: '350.00', discount: '0.00', final_price: '350.00',
        status: 'planned', scheduled_date: null, completed_date: null, procedure: null, notes: null, sort_order: 1,
        source_planned_procedure_id: null,
      }],
    }) as treatmentPlansApi.LinkablePlan;

  const withPlanWrite = { ...doctorUser, permissions: [...doctorUser.permissions, 'treatment_plans:read', 'treatment_plans:write'] };

  it('hides the "from treatment plan" picker for a caller without treatment_plans:write', async () => {
    renderEncounter();
    await user_click_add_procedure();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText(/From treatment plan/)).toBeNull();
  });

  it('shows the "from treatment plan" picker for a treatment_plans writer', async () => {
    renderEncounter(withPlanWrite);
    await user_click_add_procedure();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/From treatment plan/)).toBeInTheDocument();
  });

  it('names the planned items in the chart notation — stored 14 is FDI 26 (audit 2026-10-25 CLN-02)', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.listForPatient).mockImplementation(async (_id, opts) =>
      (opts?.linkable ? { items: [linkablePlan()] } : { items: [] }) as never);
    renderEncounter({ ...withPlanWrite, preferences: { tooth_label_mode: 'fdi' } } as typeof withPlanWrite);
    await user.click(await screen.findByText('Add procedure'));
    const dialog = await screen.findByRole('dialog');
    const picker = await within(dialog).findByLabelText(/From treatment plan/);
    expect(await within(picker).findByRole('option', { name: 'TP-00001 · Composite filling · 26 (M, O)' })).toBeInTheDocument();
    expect(within(picker).queryByRole('option', { name: /#14/ })).toBeNull();
  });

  it('picking a planned item pre-fills the fields and submits planned_procedure_id', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.listForPatient).mockImplementation(async (_id, opts) =>
      (opts?.linkable ? { items: [linkablePlan()] } : { items: [] }) as never);
    vi.mocked(encountersApi.addProcedure).mockResolvedValue({
      id: 'pr9', encounter_id: 'e1', patient_id: 'p1', service_id: 's1', provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
      name: 'Composite filling', description: null, tooth_number: 14, tooth_surface: ['M', 'O'], quantity: 1, unit_price: '350.00', discount: '0.00',
      total_price: '350.00', status: 'completed', treatment_plan_id: 'tp1', planned_procedure_id: 'item1', notes: null, performed_at: '', dental: null,
    });
    renderEncounter(withPlanWrite);
    await user.click(await screen.findByText('Add procedure'));
    const dialog = await screen.findByRole('dialog');
    const picker = await within(dialog).findByLabelText(/From treatment plan/);
    await waitFor(() => expect(within(picker).getAllByRole('option').length).toBeGreaterThan(1));
    await user.selectOptions(picker, 'item1');
    expect(within(dialog).getByLabelText(/^Name/)).toHaveValue('Composite filling');
    expect(within(dialog).getByRole('spinbutton', { name: 'Unit price' })).toHaveValue(350);
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalledWith('e1', expect.objectContaining({ planned_procedure_id: 'item1' })));
  });

  // ---- 014 US5 (S011-3): Record an open planned item from the plans card ------------------------------
  it("records an open planned item from the visit's plans card, pre-filled and linked", async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.listForPatient).mockResolvedValue({ items: [linkablePlan()] } as never);
    vi.mocked(encountersApi.addProcedure).mockResolvedValue({
      id: 'pr9', encounter_id: 'e1', patient_id: 'p1', service_id: 's1', provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
      name: 'Composite filling', description: null, tooth_number: 14, tooth_surface: ['M', 'O'], quantity: 1, unit_price: '350.00', discount: '0.00',
      total_price: '350.00', status: 'completed', treatment_plan_id: 'tp1', planned_procedure_id: 'item1', notes: null, performed_at: '', dental: null,
    });
    renderEncounter(withPlanWrite);
    await user.click(await screen.findByRole('button', { name: 'Record: Composite filling' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/^Name/)).toHaveValue('Composite filling');
    expect(within(dialog).getByRole('spinbutton', { name: 'Unit price' })).toHaveValue(350);
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalledWith('e1', expect.objectContaining({ planned_procedure_id: 'item1', name: 'Composite filling' })));
  });

  it('offers no Record to a user who cannot link procedures to plans', async () => {
    vi.mocked(treatmentPlansApi.listForPatient).mockResolvedValue({ items: [linkablePlan()] } as never);
    renderEncounter({ ...doctorUser, permissions: [...doctorUser.permissions, 'treatment_plans:read'] });
    await screen.findByText('TP-00001 · Plan');
    // 020: scoped to the Plan step — the Complaint step now has its own *Record intake* action.
    expect(step('plan').queryByRole('button', { name: /^Record/ })).toBeNull();
  });

  it('choosing "None" on a linked procedure submits a null link', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.listForPatient).mockImplementation(async (_id, opts) =>
      (opts?.linkable ? { items: [] } : { items: [linkablePlan()] }) as never);
    const linkedProcedure: encountersApi.Procedure = {
      id: 'pr10', encounter_id: 'e1', patient_id: 'p1', service_id: 's1', provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
      name: 'Composite filling', description: null, tooth_number: 14, tooth_surface: ['M', 'O'], quantity: 1, unit_price: '350.00', discount: '0.00',
      total_price: '350.00', status: 'completed', treatment_plan_id: 'tp1', planned_procedure_id: 'item1', notes: null, performed_at: '', dental: null,
    };
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ procedures: [linkedProcedure] }));
    vi.mocked(encountersApi.updateProcedure).mockResolvedValue({ ...linkedProcedure, planned_procedure_id: null, treatment_plan_id: null });
    renderEncounter(withPlanWrite);
    await screen.findByText('Visit ENC-00001');
    await step('procedures').findByText('Composite filling');
    await user.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    const dialog = await screen.findByRole('dialog');
    const picker = await within(dialog).findByLabelText(/From treatment plan/) as HTMLSelectElement;
    await waitFor(() => expect(picker.value).toBe('item1'));
    await user.selectOptions(picker, '');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.updateProcedure).toHaveBeenCalledWith('pr10', expect.objectContaining({ planned_procedure_id: null })));
  });

  it('shows a 409 link error in the dialog banner', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.listForPatient).mockImplementation(async (_id, opts) =>
      (opts?.linkable ? { items: [linkablePlan()] } : { items: [] }) as never);
    vi.mocked(encountersApi.addProcedure).mockRejectedValue(makeApiError(409, 'This planned procedure cannot be linked.'));
    renderEncounter(withPlanWrite);
    await user.click(await screen.findByText('Add procedure'));
    const dialog = await screen.findByRole('dialog');
    const picker = await within(dialog).findByLabelText(/From treatment plan/);
    await waitFor(() => expect(within(picker).getAllByRole('option').length).toBeGreaterThan(1));
    await user.selectOptions(picker, 'item1');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('This planned procedure cannot be linked.')).toBeInTheDocument();
  });

  it('renders the plans card and procedure plan badges with treatment_plans:read', async () => {
    vi.mocked(treatmentPlansApi.listForPatient).mockResolvedValue({ items: [linkablePlan()] } as never);
    const linkedProcedure: encountersApi.Procedure = {
      id: 'pr11', encounter_id: 'e1', patient_id: 'p1', service_id: 's1', provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
      name: 'Composite filling', description: null, tooth_number: 14, tooth_surface: ['M', 'O'], quantity: 1, unit_price: '350.00', discount: '0.00',
      total_price: '350.00', status: 'completed', treatment_plan_id: 'tp1', planned_procedure_id: 'item1', notes: null, performed_at: '', dental: null,
    };
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ procedures: [linkedProcedure] }));
    renderEncounter(withPlanWrite);
    await screen.findByText('Visit ENC-00001');
    expect(await step('plan').findByText('Treatment plans')).toBeInTheDocument();
    expect(await step('procedures').findByText('TP-00001')).toBeInTheDocument();
  });

  it('hides the plans card and procedure plan badges without treatment_plans:read', async () => {
    vi.mocked(treatmentPlansApi.listForPatient).mockResolvedValue({ items: [] } as never);
    renderEncounter();
    await screen.findByText('Visit ENC-00001');
    expect(document.getElementById('step-plan')).toBeNull();
    expect(screen.queryByText('TP-00001')).not.toBeInTheDocument();
  });

  it('renders the documents card for readers and lists the visit documents', async () => {
    vi.mocked(documentsApi.list).mockResolvedValue({
      items: [
        {
          id: 'd1', patient_id: 'p1', branch_id: 'b1', encounter_id: 'e1', uploaded_by: 'u2',
          file_name: 'xray.jpg', file_size: 100, mime_type: 'image/jpeg', category: 'xray', title: 'X-ray',
          description: null, tooth_numbers: [], is_private: false, archived_at: null, archived_by: null,
          created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
          uploader: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null },
          archiver: null, encounter: { id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-10-04', status: 'in_progress' },
          previewable: true,
        },
      ],
      total: 1,
      skip: 0,
      take: 20,
    });
    renderEncounter();
    expect((await screen.findAllByText('X-ray')).length).toBeGreaterThan(0);
    expect(documentsApi.list).toHaveBeenCalledWith('p1', { encounter_id: 'e1' });
  });

  // ---- 013 US3 ------------------------------------------------------------------------------------
  const pulpitis: encountersApi.Diagnosis = finding();
  const renderWithRoutes = (user = doctorUser) =>
    renderPage(<Encounter />, {
      route: '/encounters/e1',
      path: '/encounters/:id',
      user,
      extraRoutes: (
        <>
          <Route path="/appointments" element={<p>appointments page</p>} />
          <Route path="/encounters" element={<p>visits page</p>} />
        </>
      ),
    });
  const typeNotes = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
    const box = await screen.findByLabelText(/Visit details/);
    await user.type(box, text);
    return box;
  };

  // Live walk 2026-10-20: the box sat under the card title with no label of its own — a screen reader announced only
  // "edit text".
  it('names the chief complaint box for assistive technology', async () => {
    renderEncounter();
    expect(await screen.findByRole('textbox', { name: 'Chief complaint' })).toBeInTheDocument();
  });

  it('keeps unsaved notes through a diagnosis save, without reloading the page (B009-1, B009-3)', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.addDiagnosis).mockResolvedValue(pulpitis);
    vi.mocked(encountersApi.update).mockResolvedValue(detail({ clinical_notes: 'Deep caries on 14' }));
    renderEncounter();
    const box = await screen.findByLabelText(/Visit details/);
    fireEvent.change(box, { target: { value: 'Deep caries on 14' } });
    const dialog = await openFreeText(user, 'Pulpitis');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addDiagnosis).toHaveBeenCalledWith('e1', expect.objectContaining({ name: 'Pulpitis' })));
    expect(box).toHaveValue('Deep caries on 14');
    expect(encountersApi.get).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Loading...')).toBeNull();
  });

  it('saves pending notes before completing the visit (B009-1, MVP v1.5 §9 rule 10)', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.update).mockResolvedValue(detail({ clinical_notes: 'Deep caries on 14' }));
    vi.mocked(encountersApi.complete).mockResolvedValue(detail({ status: 'completed', clinical_notes: 'Deep caries on 14' }));
    renderEncounter();
    await typeNotes(user, 'Deep caries on 14');
    await user.click(header().getByRole('button', { name: 'Close visit' }));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(encountersApi.complete).toHaveBeenCalledWith('e1'));
    expect(encountersApi.update).toHaveBeenCalledWith('e1', expect.objectContaining({ clinical_notes: 'Deep caries on 14' }));
    expect(vi.mocked(encountersApi.update).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(encountersApi.complete).mock.invocationCallOrder[0]);
  });

  it('does not complete the visit when the pending notes cannot be saved (B009-1)', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.update).mockRejectedValue(makeApiError(400, 'Notes are too long'));
    renderEncounter();
    await typeNotes(user, 'Deep caries on 14');
    await user.click(header().getByRole('button', { name: 'Close visit' }));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText('Notes are too long')).toBeInTheDocument();
    expect(encountersApi.complete).not.toHaveBeenCalled();
  });

  it('saves the follow-up before opening the booking, and stays when that fails (B009-1)', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.update).mockRejectedValueOnce(makeApiError(400, 'Invalid date')).mockResolvedValue(detail({ follow_up_needed: true, follow_up_date: '2026-10-18' }));
    renderWithRoutes();
    await user.click(await screen.findByLabelText('Follow-up needed'));
    fireEvent.change(screen.getByLabelText(/^Follow-up date/), { target: { value: '2026-10-18' } });
    const followUp = step('summary');
    const followUpCard = within(followUp.getByRole('heading', { name: 'Follow-up' }).closest('section') as HTMLElement);
    await user.click(followUpCard.getByRole('button', { name: 'Book follow-up' }));
    expect(await screen.findByText('Invalid date')).toBeInTheDocument();
    expect(screen.queryByText('appointments page')).toBeNull();
    await user.click(followUpCard.getByRole('button', { name: 'Book follow-up' }));
    expect(await screen.findByText('appointments page')).toBeInTheDocument();
    expect(encountersApi.update).toHaveBeenLastCalledWith('e1', expect.objectContaining({ follow_up_needed: true, follow_up_date: '2026-10-18' }));
  });

  it.each(['Save Changes', 'Book follow-up'])('keeps the follow-up draft on denied %s', async (action) => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.update).mockRejectedValue(makeApiError(403, 'Visit access changed'));
    renderWithRoutes();
    await user.click(await screen.findByLabelText('Follow-up needed'));
    const date = screen.getByLabelText(/^Follow-up date/);
    fireEvent.change(date, { target: { value: '2026-10-18' } });
    const card = within(step('summary').getByRole('heading', { name: 'Follow-up' }).closest('section') as HTMLElement);
    await user.click(card.getByRole('button', { name: action }));

    expect(await screen.findByText(/Your notes are still here, but are not saved/)).toBeInTheDocument();
    expect(date).toBeDisabled();
    expect(date).toHaveValue('2026-10-18');
    expect(card.queryByRole('button', { name: 'Book follow-up' })).toBeNull();
    expect(screen.queryByText('appointments page')).toBeNull();
    expect(encountersApi.update).toHaveBeenCalledTimes(1);
  });

  it('asks before leaving the visit with unsaved notes (B009-1)', async () => {
    const user = userEvent.setup();
    renderWithRoutes();
    await typeNotes(user, 'Unsaved');
    await user.click(screen.getByRole('button', { name: 'Back to visits' }));
    expect(await screen.findByRole('dialog', { name: 'Unsaved notes' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Stay' }));
    expect(screen.getByLabelText(/Visit details/)).toHaveValue('Unsaved');
    await user.click(screen.getByRole('button', { name: 'Back to visits' }));
    await user.click(await screen.findByRole('button', { name: 'Leave' }));
    expect(await screen.findByText('visits page')).toBeInTheDocument();
  });

  it('keeps a dirty draft, blocks completion and preserves the leave guard after update permission is revoked', async () => {
    const user = userEvent.setup();
    const RevokeEditGrant = () => {
      const { user: current, updateUser } = useAuth();
      return <>
        <output data-testid="encounter-update-grant">{current?.permissions.includes('encounters:update') ? 'granted' : 'revoked'}</output>
        <button onClick={() => current && updateUser({ permissions: current.permissions.filter((permission) => permission !== 'encounters:update') })}>
          Revoke encounter edit
        </button>
      </>;
    };
    renderPage(<><Encounter /><RevokeEditGrant /></>, {
      route: '/encounters/e1', path: '/encounters/:id', user: doctorUser,
      extraRoutes: <Route path="/encounters" element={<p>visits page</p>} />,
    });
    const notes = await screen.findByLabelText(/Visit details/);
    fireEvent.change(notes, { target: { value: 'Draft kept after grant removal' } });
    expect(encountersApi.update).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save notes' })).not.toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Revoke encounter edit' }));

    expect(screen.getByTestId('encounter-update-grant')).toHaveTextContent('revoked');
    expect(screen.getByText(/Your notes are still here, but are not saved/)).toBeInTheDocument();
    expect(notes).toHaveValue('Draft kept after grant removal');
    await user.click(header().getByRole('button', { name: 'Close visit' }));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(encountersApi.update).not.toHaveBeenCalled();
    expect(encountersApi.complete).not.toHaveBeenCalled();
    expect(notes).toHaveValue('Draft kept after grant removal');
    await user.click(screen.getByRole('button', { name: 'Back to visits' }));
    expect(await screen.findByRole('dialog', { name: 'Unsaved notes' })).toBeInTheDocument();
    expect(encountersApi.update).not.toHaveBeenCalled();
  });

  it('disables visit notes when the server reports that episode editing is unavailable', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ episode_can_edit: false }));
    renderWithRoutes();

    expect(await screen.findByLabelText(/Visit details/)).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save notes' })).not.toBeInTheDocument();
    expect(encountersApi.update).not.toHaveBeenCalled();
  });

  it.each([403, 404])('stops autosave and keeps the draft when closing the visit hits a %i save denial', async (status) => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.update).mockRejectedValue(makeApiError(status, 'Visit access changed'));
    renderWithRoutes();
    const notes = await screen.findByLabelText(/Visit details/);
    fireEvent.change(notes, { target: { value: 'Draft at closure' } });
    await user.click(header().getByRole('button', { name: 'Close visit' }));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    expect(await screen.findByText(/Your notes are still here, but are not saved/)).toBeInTheDocument();
    expect(notes).toBeDisabled();
    expect(notes).toHaveValue('Draft at closure');
    expect(encountersApi.update).toHaveBeenCalledTimes(1);
    expect(encountersApi.complete).not.toHaveBeenCalled();
  });

  it('keeps unsaved notes and stops editing on a server authority denial', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ episode_can_edit: true }));
    vi.mocked(encountersApi.update).mockRejectedValue(makeApiError(403, 'You are no longer responsible for this visit.'));
    renderWithRoutes();
    const notes = await screen.findByLabelText(/Visit details/);
    fireEvent.change(notes, { target: { value: 'Unsaved draft after takeover' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save notes' }));

    expect(await screen.findByText(/Your notes are still here, but are not saved/)).toBeInTheDocument();
    expect(notes).toBeDisabled();
    expect(notes).toHaveValue('Unsaved draft after takeover');
    expect(encountersApi.update).toHaveBeenCalledTimes(1);
  });

  // Clinic tester note 2026-11-05: the server trims what it stores, so a note typed with a trailing space or line break (or a suggestion inserted on a new
  // line) never equalled the saved text - the "Unsaved notes" prompt came up after a successful save.
  it('does not ask about unsaved notes after a save whose text the server trimmed (tester note 2026-11-05)', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.update).mockImplementation(async (_id, input) => detail({ clinical_notes: String(input.clinical_notes ?? '').trim() || null }));
    renderWithRoutes();
    const box = await screen.findByLabelText(/Visit details/);
    fireEvent.change(box, { target: { value: 'Needs a crown \n' } });
    await user.click(screen.getByRole('button', { name: 'Save notes' }));
    await waitFor(() => expect(encountersApi.update).toHaveBeenCalledTimes(1));
    expect(box).toHaveValue('Needs a crown \n'); // what the person typed stays in the box
    await user.click(screen.getByRole('button', { name: 'Back to visits' }));
    expect(await screen.findByText('visits page')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Unsaved notes' })).toBeNull();
  });

  it('still asks when the typed text differs from the saved text beyond its edges, and not for edge whitespace alone', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ clinical_notes: 'Saved note' }));
    renderWithRoutes();
    const box = await screen.findByLabelText(/Visit details/);
    fireEvent.change(box, { target: { value: 'Saved note\n\n  ' } }); // only trailing whitespace added: nothing would change on the server
    await user.click(screen.getByRole('button', { name: 'Back to visits' }));
    expect(await screen.findByText('visits page')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Unsaved notes' })).toBeNull();
  });

  it('asks again when real text is added after the trailing whitespace', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ clinical_notes: 'Saved note' }));
    renderWithRoutes();
    const box = await screen.findByLabelText(/Visit details/);
    fireEvent.change(box, { target: { value: 'Saved note \n more' } });
    await user.click(screen.getByRole('button', { name: 'Back to visits' }));
    expect(await screen.findByRole('dialog', { name: 'Unsaved notes' })).toBeInTheDocument();
  });

  it('keeps unsaved notes when the language changes (B009-1)', async () => {
    const user = userEvent.setup();
    renderEncounter();
    await typeNotes(user, 'Draft');
    await switchLanguage('ar');
    expect(await screen.findByText('الأعراض والعلامات')).toBeInTheDocument();
    expect(encountersApi.get).toHaveBeenCalledTimes(1);
    expect(screen.getByDisplayValue('Draft')).toBeInTheDocument();
  });

  it('cancels a procedure recorded by mistake, with confirmation (B009-5)', async () => {
    const user = userEvent.setup();
    const filling: encountersApi.Procedure = {
      id: 'p1', encounter_id: 'e1', patient_id: 'p1', service_id: null, provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
      name: 'Filling', description: null, tooth_number: null, tooth_surface: [], quantity: 1, unit_price: '100.00', discount: '0.00',
      total_price: '100.00', status: 'completed', treatment_plan_id: null, planned_procedure_id: null, notes: null, performed_at: '', dental: null,
    };
    const scaling = { ...filling, id: 'p2', name: 'Scaling', total_price: '50.00' };
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ procedures: [filling, scaling] }));
    vi.mocked(encountersApi.updateProcedure).mockReset().mockResolvedValue({ ...filling, status: 'cancelled' });
    renderEncounter();
    expect(await screen.findByTestId('visit-total')).toHaveTextContent('150.00');
    await user.click(within(step('procedures').getByText('Filling').closest('tr')!).getByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel procedure' }));
    await user.click(within(dialog).getByRole('button', { name: 'Keep procedure' }));
    expect(encountersApi.updateProcedure).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel procedure' }));
    await user.click(within(dialog).getAllByRole('button', { name: 'Cancel procedure' }).at(-1)!);
    await waitFor(() => expect(encountersApi.updateProcedure).toHaveBeenCalledWith('p1', { status: 'cancelled' }));
    expect(await screen.findByText('Procedure cancelled')).toBeInTheDocument();
    expect(screen.getByTestId('visit-total')).toHaveTextContent('50.00');
  });

  it('offers no Cancel procedure on an already cancelled procedure (B009-5)', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.get).mockResolvedValue(detail({
      procedures: [{
        id: 'p1', encounter_id: 'e1', patient_id: 'p1', service_id: null, provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
        name: 'Filling', description: null, tooth_number: null, tooth_surface: [], quantity: 1, unit_price: '100.00', discount: '0.00',
        total_price: '100.00', status: 'cancelled', treatment_plan_id: null, planned_procedure_id: null, notes: null, performed_at: '', dental: null,
      }],
    }));
    renderEncounter();
    await screen.findByText('Visit ENC-00001');
    await user.click(within((await step('procedures').findByText('Filling')).closest('tr')!).getByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Cancel procedure' })).toBeNull();
  });

  it('reads the typed tooth in the chart notation — FDI 24 is stored as Universal 12 (B010-1)', async () => {
    const user = userEvent.setup();
    localStorage.setItem('dental.labelMode', 'fdi');
    vi.mocked(encountersApi.addProcedure).mockResolvedValue({
      id: 'pr9', encounter_id: 'e1', patient_id: 'p1', service_id: null, provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
      name: 'Filling', description: null, tooth_number: 12, tooth_surface: [], quantity: 1, unit_price: '10.00', discount: '0.00',
      total_price: '10.00', status: 'completed', treatment_plan_id: null, planned_procedure_id: null, notes: null, performed_at: '', dental: null,
    });
    try {
      renderEncounter();
      await user.click(await screen.findByText('Add procedure'));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText(/^Name/), 'Filling');
      await user.type(within(dialog).getByRole('spinbutton', { name: 'Unit price' }), '10');
      const tooth = within(dialog).getByLabelText(/^Tooth number/, { selector: 'input' });
      await user.type(tooth, '19');
      await user.tab();
      expect(within(dialog).getByText('Not a tooth in FDI numbering')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
      expect(encountersApi.addProcedure).not.toHaveBeenCalled();
      await user.clear(tooth);
      await user.type(tooth, '24');
      expect(within(dialog).getByText('Upper left first premolar')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalledWith('e1', expect.objectContaining({ tooth_number: 12 })));
    } finally {
      localStorage.removeItem('dental.labelMode');
    }
  });

  it('offers Complete visit only to providers (B009-6)', async () => {
    renderEncounter(ownerNonProvider);
    await screen.findByText('Visit ENC-00001');
    expect(screen.queryByText('Close visit')).toBeNull();
    expect(screen.getByText('Cancel visit')).toBeInTheDocument();
  });

  it('confirms a saved follow-up (B009-8)', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.update).mockResolvedValue(detail({ follow_up_needed: true }));
    renderEncounter();
    await user.click(await screen.findByLabelText('Follow-up needed'));
    await user.click(within(screen.getByText('Follow-up').closest('section')!).getByRole('button', { name: 'Save Changes' }));
    // F-024: said beside the Save button (a status line), not as a toast in the corner that covers *Complete visit*
    const saved = await screen.findByTestId('follow-up-saved');
    expect(saved).toHaveTextContent('Follow-up saved');
    expect(saved).toHaveAttribute('role', 'status');
  });

  it('sets the follow-up date with one click (014 S009-7)', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.get).mockResolvedValue(detail());
    renderEncounter();
    await user.click(await screen.findByLabelText('Follow-up needed'));
    await user.click(screen.getByRole('button', { name: '+2 weeks' }));
    expect(screen.getByLabelText('Follow-up date')).toHaveValue(addDays(localToday(), 14));
    await user.click(screen.getByRole('button', { name: '+6 months' }));
    expect(screen.getByLabelText('Follow-up date')).toHaveValue(addMonths(localToday(), 6));
  });

  // ---- 014 US5 (S009-5, S012-10) — the visit header -----------------------------------------------------
  it('keeps Complete visit in the sticky page header, with its confirmation', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.get).mockResolvedValue(detail());
    renderEncounter();
    await screen.findByText('Visit ENC-00001');
    const complete = header().getByRole('button', { name: 'Close visit' });
    expect(complete.closest('.sticky')).not.toBeNull();
    await user.click(complete);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('attaches a document from the header straight into this visit', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(detail());
    renderEncounter();
    await screen.findByRole('button', { name: 'Attach document' });
    await userEvent.upload(screen.getByTestId('visit-attach-document-input'), new File(['x'], 'intraoral.jpg', { type: 'image/jpeg' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('intraoral.jpg')).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Visit')).toBeNull();
    // 044 (found by the e2e run): the upload dialog lives in the Documents section — picking files from the header opens
    // that section, else the dialog stays inside a hidden one and nothing appears.
    expect(document.getElementById('step-documents')).toHaveAttribute('data-panel-open', 'true');
  });

  // ---- 014 US6 (S009-4) — procedures in a series ------------------------------------------------------------
  it('adds two procedures without reopening the dialog', async () => {
    const user = userEvent.setup();
    let n = 0;
    vi.mocked(encountersApi.addProcedure).mockImplementation(async (_e, input) => ({
      id: `pr${++n}`, encounter_id: 'e1', patient_id: 'p1', service_id: null, provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
      name: input.name ?? '', description: null, tooth_number: null, tooth_surface: [], quantity: 1, unit_price: String(input.unit_price), discount: '0.00',
      total_price: String(input.unit_price), status: 'completed', treatment_plan_id: null, planned_procedure_id: null, notes: null, performed_at: '', dental: null,
    }));
    renderEncounter();
    await user.click(await screen.findByText('Add procedure'));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Name/), 'Scaling');
    await user.type(within(dialog).getByRole('spinbutton', { name: 'Unit price' }), '100');
    await user.click(within(dialog).getByRole('button', { name: 'Save and add another' }));
    await waitFor(() => expect(within(dialog).getByLabelText(/^Name/)).toHaveValue(''));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/^Name/), 'Polishing');
    await user.type(within(dialog).getByRole('spinbutton', { name: 'Unit price' }), '50');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(encountersApi.addProcedure).toHaveBeenCalledTimes(2);
    expect(step('procedures').getByText('Scaling')).toBeInTheDocument();
    expect(step('procedures').getByText('Polishing')).toBeInTheDocument();
  });

  // ---- 017: findings ---------------------------------------------------------------------------------
  it('removes a finding after confirming', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ diagnoses: [finding()] }));
    vi.mocked(encountersApi.removeDiagnosis).mockResolvedValue({ id: 'd1' });
    renderEncounter();
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(encountersApi.removeDiagnosis).toHaveBeenCalledWith('d1'));
    await waitFor(() => expect(screen.queryByText('Pulpitis')).toBeNull());
  });

  it('reloads only the patient alerts after a chronic condition was saved, keeping unsaved notes', async () => {
    const user = userEvent.setup();
    const chronic = finding({ id: 'd8', kind: 'chronic_condition', type: null, certainty: null, name: 'Hypertension' });
    vi.mocked(encountersApi.addDiagnosis).mockResolvedValue(chronic);
    vi.mocked(encountersApi.get)
      .mockResolvedValueOnce(detail())
      .mockResolvedValueOnce(detail({
        patient: { ...detail().patient, alerts: { allergies: null, chronic_conditions: 'Hypertension', current_medications: null, no_show_flag: false } },
        diagnoses: [chronic],
      }));
    renderEncounter();
    const box = await typeNotes(user, 'Draft note');
    const manager = await openFindingManager('Chronic conditions');
    const search = manager.getByRole('combobox', { name: 'Search chronic conditions' });
    await user.click(search);
    await user.type(search, 'Hypertension');
    await user.click(await screen.findByRole('option', { name: 'Add "Hypertension" as free text' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save Changes' }));
    // 021 FR-026: the alerts live in the patient strip of the sticky header.
    await waitFor(() => expect(within(screen.getByTestId('patient-strip')).getByText('Chronic conditions: Hypertension')).toBeInTheDocument());
    expect(box).toHaveValue('Draft note');
    expect(encountersApi.get).toHaveBeenCalledTimes(2);
  });

  describe('assistant (record-findings, no visit update)', () => {
    beforeEach(() => {
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ diagnoses: [finding()] }));
    });

    it('offers symptoms and signs only, and hides every write control of the visit', async () => {
      renderEncounter(assistantUser);
      await screen.findByText('Visit ENC-00001');
      const manager = await openFindingManager('Signs and symptoms');
      expect(manager.getByRole('radio', { name: 'Symptom' })).toBeInTheDocument();
      expect(manager.getByRole('radio', { name: 'Sign' })).toBeInTheDocument();
      expect(screen.queryByRole('radio', { name: 'Diagnosis' })).toBeNull();
      expect(screen.queryByRole('radio', { name: 'Chronic condition' })).toBeNull();
      expect(screen.queryByText('Close visit')).toBeNull();
      expect(screen.queryByText('Cancel visit')).toBeNull();
      expect(screen.queryByText('Save notes')).toBeNull();
      expect(screen.queryByText('Add procedure')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
      expect(screen.getByLabelText(/Visit details/)).toBeDisabled();
    });

    it('records a symptom', async () => {
      const user = userEvent.setup();
      vi.mocked(catalogApi.search).mockResolvedValue([
        { id: 's1', kind: 'symptom', code_system: 'local', code: null, name: 'Toothache', name_ar: 'ألم في السن', synonyms: [], dental_condition: null, tooth_status: null, is_system: true, is_active: true },
      ]);
      vi.mocked(catalogApi.search).mockResolvedValue([
        { id: 's1', kind: 'symptom', code_system: 'local', code: null, name: 'Toothache', name_ar: 'ألم في السن', synonyms: [], dental_condition: null, tooth_status: null, is_system: true, is_active: true },
      ]);
      vi.mocked(encountersApi.addDiagnosis).mockResolvedValue(finding({ id: 'd6', kind: 'symptom', type: null, certainty: null, name: 'Toothache' }));
      renderEncounter(assistantUser);
      const manager = await openFindingManager('Signs and symptoms');
      await user.click(manager.getByRole('radio', { name: 'Symptom' }));
      const search = manager.getByRole('combobox', { name: 'Search signs and symptoms' });
      await user.click(search);
      await user.type(search, 'Toothache');
      await user.click((await screen.findAllByRole('option', { name: /Toothache/ }))[0]);
      await waitFor(() => expect(encountersApi.addDiagnosis).toHaveBeenCalledWith('e1', { kind: 'symptom', catalog_item_id: 's1' }));
      expect(await screen.findByRole('heading', { name: 'Symptoms' })).toBeInTheDocument();
    });
  });

  // ---- 018: the guided visit ---------------------------------------------------------------------------------
  describe('guided visit (018)', () => {
    const CHART = { id: 'chart1', patient_id: 'p1', chart_type: 'adult' as const, notes: null, last_updated_at: '', created_at: '' };
    const full = { ...doctorUser, permissions: [...doctorUser.permissions, 'dental_chart:read', 'dental_chart:write', 'treatment_plans:read', 'treatment_plans:write'] };
    const stepButton = (id: string) => document.querySelector(`[data-testid="step-bar"] [data-step="${id}"]`) as HTMLElement;
    const stepIds = () => Array.from(document.querySelectorAll('[data-testid="step-bar"] [data-step]')).map((b) => b.getAttribute('data-step'));
    const done = (id: string) => stepButton(id).getAttribute('data-done') === 'true';
    const scrollSpy = vi.fn();
    const proc = (over: Partial<encountersApi.Procedure> = {}): encountersApi.Procedure => ({
      id: 'pr1', encounter_id: 'e1', patient_id: 'p1', service_id: null, provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
      name: 'Filling', description: null, tooth_number: null, tooth_surface: [], quantity: 1, unit_price: '100.00', discount: '0.00',
      total_price: '100.00', status: 'completed', treatment_plan_id: null, planned_procedure_id: null, notes: null, performed_at: '', dental: null, ...over,
    });

    beforeEach(() => {
      scrollSpy.mockReset();
      Element.prototype.scrollIntoView = scrollSpy;
    });

    it('shows one button per section under the patient and visit cards (reception walk 2026-10-19)', async () => {
      renderEncounter(full);
      await screen.findByText('Visit ENC-00001');
      expect(stepButton('diagnosis').closest('.sticky')).toBeNull();
      // 051 (MVP v1.49 §9 rule 16): *Visits*, then one *Diagnosis* section in place of *Complaint and notes* and *Diagnosis*.
      expect(stepIds()).toEqual(['history', 'diagnosis', 'procedures', 'chart', 'perio', 'plan', 'documents', 'summary']);
    });

    it('opens one section at a time and keeps the choice in the address', async () => {
      const user = userEvent.setup();
      renderEncounter(full);
      await screen.findByText('Visit ENC-00001');
      expect(stepButton('diagnosis')).toHaveAttribute('aria-pressed', 'true');
      expect(document.getElementById('step-diagnosis')).toHaveAttribute('data-panel-open', 'true');
      expect(document.getElementById('step-procedures')).toHaveClass('hidden');
      await user.click(stepButton('procedures'));
      expect(stepButton('procedures')).toHaveAttribute('aria-pressed', 'true');
      expect(stepButton('diagnosis')).toHaveAttribute('aria-pressed', 'false');
      expect(document.getElementById('step-procedures')).not.toHaveClass('hidden');
      expect(document.getElementById('step-diagnosis')).toHaveClass('hidden');
    });

    it('opens a finished visit on its Summary', async () => {
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'completed' }));
      renderEncounter(full);
      await screen.findByText('Visit ENC-00001');
      expect(stepButton('summary')).toHaveAttribute('aria-pressed', 'true');
    });

    it('drops Plan without treatment_plans:read and Chart without dental_chart:read', async () => {
      renderEncounter();
      await screen.findByText('Visit ENC-00001');
      expect(stepIds()).toEqual(['history', 'diagnosis', 'procedures', 'perio', 'documents', 'summary']);
      cleanup();
      renderEncounter({ ...doctorUser, permissions: [...doctorUser.permissions, 'dental_chart:read'] });
      await screen.findByText('Visit ENC-00001');
      expect(stepIds()).toEqual(['history', 'diagnosis', 'procedures', 'chart', 'perio', 'documents', 'summary']);
    });

    it('ticks Diagnosis only for a recorded diagnosis (051: not for a complaint), and Procedures as they are recorded (FR-005)', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ chief_complaint: null }));
      vi.mocked(encountersApi.update).mockResolvedValue(detail({ chief_complaint: 'Toothache' }));
      vi.mocked(encountersApi.addDiagnosis).mockResolvedValue(finding());
      vi.mocked(encountersApi.addProcedure).mockResolvedValue(proc());
      renderEncounter();
      await screen.findByText('Visit ENC-00001');
      expect(done('diagnosis')).toBe(false);

      await user.type(document.querySelector('textarea[name="chief_complaint"]') as HTMLElement, 'Toothache');
      await user.click(screen.getByRole('button', { name: 'Save notes' }));
      await waitFor(() => expect(encountersApi.update).toHaveBeenCalled());
      expect(done('diagnosis')).toBe(false);

      const dialog = await openFreeText(user, 'Pulpitis');
      await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(done('diagnosis')).toBe(true));
      await user.click(within(await screen.findByRole('dialog', { name: 'Diagnosis' })).getByRole('button', { name: 'Done' }));

      expect(done('procedures')).toBe(false);
      await user.click(await screen.findByText('Add procedure'));
      const procDialog = await screen.findByRole('dialog');
      await user.type(within(procDialog).getByLabelText(/^Name/), 'Filling');
      await user.type(within(procDialog).getByRole('spinbutton', { name: 'Unit price' }), '100');
      await user.click(within(procDialog).getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(done('procedures')).toBe(true));
    });

    // Audit CLN-04 (MVP v1.61.1 §9 rule 29): a save refused as stale says so, keeps the typed text and offers a reload that shows the other save.
    it('a notes save refused as stale keeps the typed text; Reload the visit shows what the other person saved and the next save names the new version', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ updated_at: '2026-10-04T09:00:00.000Z', chief_complaint: null }));
      vi.mocked(encountersApi.update)
        .mockRejectedValueOnce(makeApiError(409, 'This record was changed by someone else', {}, { code: 'stale_write' }))
        .mockResolvedValueOnce(detail({ updated_at: '2026-10-04T09:10:00.000Z', chief_complaint: 'My complaint', clinical_notes: 'Their note' }));
      renderEncounter();
      await screen.findByText('Visit ENC-00001');

      const field = document.querySelector('textarea[name="chief_complaint"]') as HTMLTextAreaElement;
      await user.type(field, 'My complaint');
      await user.click(screen.getByRole('button', { name: 'Save notes' }));
      expect(encountersApi.update).toHaveBeenLastCalledWith('e1', expect.objectContaining({ expected_updated_at: '2026-10-04T09:00:00.000Z' }));
      const notice = await screen.findByTestId('stale-visit-notice');
      expect(notice).toHaveTextContent('This visit was changed by someone else');
      expect(field).toHaveValue('My complaint');

      vi.mocked(encountersApi.get).mockResolvedValue(detail({ updated_at: '2026-10-04T09:05:00.000Z', chief_complaint: null, clinical_notes: 'Their note' }));
      await user.click(within(notice).getByRole('button', { name: 'Reload the visit' }));
      const latest = await screen.findByTestId('stale-visit-latest');
      expect(latest).toHaveTextContent('Their note');
      expect(document.querySelector('textarea[name="chief_complaint"]')).toHaveValue('My complaint');

      await user.click(screen.getByRole('button', { name: 'Save notes' }));
      await waitFor(() => expect(encountersApi.update).toHaveBeenCalledTimes(2));
      expect(encountersApi.update).toHaveBeenLastCalledWith('e1', expect.objectContaining({ expected_updated_at: '2026-10-04T09:05:00.000Z', chief_complaint: 'My complaint' }));
      await waitFor(() => expect(screen.queryByTestId('stale-visit-latest')).toBeNull());
    });

    // Audit CLN-04 / T127: the other writes on the visit name the version they were decided from, and a refusal offers the reload.
    it('*Treatment finished* decided from a read that moved on is refused on the page, and the reload lets it be decided again on the new version', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ updated_at: '2026-10-04T09:00:00.000Z', case_closed: false }));
      vi.mocked(encountersApi.setCase)
        .mockRejectedValueOnce(makeApiError(409, 'This record was changed by someone else', {}, { code: 'stale_write' }))
        .mockResolvedValueOnce(detail({ updated_at: '2026-10-04T09:20:00.000Z', case_closed: true }));
      renderEncounter();
      await screen.findByText('Visit ENC-00001');

      await user.click(screen.getByRole('checkbox', { name: 'Treatment finished' }));
      expect(encountersApi.setCase).toHaveBeenLastCalledWith('e1', true, '2026-10-04T09:00:00.000Z');
      const notice = await screen.findByTestId('stale-visit-notice');
      expect(notice).toHaveTextContent('This visit was changed by someone else');
      expect(notice).toHaveTextContent('your change was not made');

      vi.mocked(encountersApi.get).mockResolvedValue(detail({ updated_at: '2026-10-04T09:10:00.000Z', case_closed: false }));
      await user.click(within(notice).getByRole('button', { name: 'Reload the visit' }));
      const reloaded = await screen.findByTestId('stale-visit-latest');
      expect(reloaded).toHaveTextContent('The visit is reloaded');
      await user.click(within(reloaded).getByRole('button', { name: 'Hide' }));

      await user.click(screen.getByRole('checkbox', { name: 'Treatment finished' }));
      await waitFor(() => expect(encountersApi.setCase).toHaveBeenLastCalledWith('e1', true, '2026-10-04T09:10:00.000Z'));
      await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Treatment finished' })).toBeChecked());
    });

    it('the treatment-plan link names the visit version too, and a stale refusal shows the notice instead of a toast', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ updated_at: '2026-10-04T09:00:00.000Z', treatment_plan_id: null }));
      vi.mocked(treatmentPlansApi.listForPatient).mockResolvedValue({ items: [{ id: 'tp1', plan_number: 'TP-00001', title: 'Plan', status: 'accepted' }] } as never);
      vi.mocked(encountersApi.setTreatmentPlan).mockRejectedValueOnce(makeApiError(409, 'This record was changed by someone else', {}, { code: 'stale_write' }));
      // The plan link is on the visit page with Plans Read.
      renderEncounter({ ...doctorUser, permissions: [...doctorUser.permissions, 'treatment_plans:read'] });
      await screen.findByText('Visit ENC-00001');

      await user.click(await screen.findByRole('button', { name: /TP-00001/ }));
      expect(encountersApi.setTreatmentPlan).toHaveBeenLastCalledWith('e1', 'tp1', '2026-10-04T09:00:00.000Z');
      expect(await screen.findByTestId('stale-visit-notice')).toHaveTextContent('This visit was changed by someone else');
    });

    it('clears the Diagnosis tick when the last diagnosis is removed', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ diagnoses: [finding()] }));
      vi.mocked(encountersApi.removeDiagnosis).mockResolvedValue({ id: 'd1' });
      renderEncounter();
      await screen.findByText('Visit ENC-00001');
      expect(done('diagnosis')).toBe(true);
      await user.click(within(document.getElementById('step-diagnosis') as HTMLElement).getByRole('button', { name: 'Delete' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
      await waitFor(() => expect(done('diagnosis')).toBe(false));
    });

    it('ticks Plan for a plan created in this visit', async () => {
      vi.mocked(treatmentPlansApi.listForPatient).mockResolvedValue({ items: [{ id: 'tp1', plan_number: 'TP-00001', title: 'Plan', encounter_id: 'e1' }] } as never);
      renderEncounter(full);
      await screen.findByText('Visit ENC-00001');
      await waitFor(() => expect(done('plan')).toBe(true));
    });

    it('scrolls a step into view and focuses it when its button is clicked (FR-004)', async () => {
      const user = userEvent.setup();
      renderEncounter(full);
      await screen.findByText('Visit ENC-00001');
      await user.click(stepButton('plan'));
      const section = document.getElementById('step-plan');
      expect(scrollSpy.mock.contexts[0]).toBe(section);
      expect(document.activeElement).toBe(section);
    });

    it('the Dental chart button opens the chart section', async () => {
      const user = userEvent.setup();
      renderEncounter(full);
      await screen.findByText('Visit ENC-00001');
      await user.click(panelBar().getByRole('button', { name: /Dental chart/ }));
      expect(scrollSpy.mock.contexts[0]).toBe(document.getElementById('step-chart'));
      expect(document.getElementById('step-chart')).toHaveAttribute('data-panel-open', 'true');
    });

    it('never blocks: completes a visit with unticked steps', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ chief_complaint: null }));
      vi.mocked(encountersApi.complete).mockResolvedValue(detail({ status: 'completed' }));
      renderEncounter();
      await screen.findByText('Visit ENC-00001');
      expect(done('diagnosis')).toBe(false);
      await user.click(header().getByRole('button', { name: 'Close visit' }));
      await user.click(screen.getByRole('button', { name: 'Confirm' }));
      await waitFor(() => expect(encountersApi.complete).toHaveBeenCalledWith('e1'));
    });

    it('moves New treatment plan into the Plan step', async () => {
      renderEncounter(full);
      await screen.findByText('Visit ENC-00001');
      expect(within(document.getElementById('step-plan') as HTMLElement).getByRole('button', { name: 'New treatment plan' })).toBeInTheDocument();
    });

    // ---- US2: the chart inside the visit -------------------------------------------------------------------
    const withChart = async (teeth = adultTeethOf()) => {
      vi.mocked(dentalApi.getChart).mockResolvedValue(CHART);
      vi.mocked(dentalApi.listTeeth).mockResolvedValue(teeth);
      vi.mocked(dentalApi.toothProcedures).mockResolvedValue([]);
    };
    const adultTeethOf = () => fixtures.adultTeeth();
    let fixtures: typeof import('../components/dental/fixtures');
    beforeEach(async () => {
      fixtures = await import('../components/dental/fixtures');
    });

    it('offers Plan procedure from the inline chart on an open visit with treatment_plans:write', async () => {
      const user = userEvent.setup();
      await withChart();
      renderEncounter(full);
      await screen.findByTestId('odontogram');
      await user.click(document.querySelector('g[data-tooth-number="14"]') as unknown as Element);
      expect(await screen.findByRole('button', { name: 'Plan procedure' })).toBeInTheDocument();
    });

    it('Mark chart reviewed ticks Chart and Undo clears it', async () => {
      const user = userEvent.setup();
      await withChart();
      renderEncounter(full);
      await screen.findByTestId('odontogram');
      expect(done('chart')).toBe(false);
      await user.click(screen.getByRole('button', { name: 'Mark chart reviewed' }));
      expect(done('chart')).toBe(true);
      expect(screen.getByText('Chart reviewed')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Undo' }));
      expect(done('chart')).toBe(false);
      expect(screen.getByRole('button', { name: 'Mark chart reviewed' })).toBeInTheDocument();
    });

    it('ticks Chart for a condition added in this visit but not for one from another visit', async () => {
      await withChart(fixtures.adultTeeth({ 14: { conditions: [fixtures.conditionFor({ id: 'c1', condition: 'caries', encounter_id: 'e1' })] } }));
      renderEncounter(full);
      await screen.findByTestId('odontogram');
      await waitFor(() => expect(done('chart')).toBe(true));
      cleanup();
      await withChart(fixtures.adultTeeth({ 14: { conditions: [fixtures.conditionFor({ id: 'c2', condition: 'caries', encounter_id: 'other' })] } }));
      renderEncounter(full);
      await screen.findByTestId('odontogram');
      expect(done('chart')).toBe(false);
    });

    it('shows a read-only chart on a completed visit: no Treat, no Plan, no Mark chart reviewed', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'completed' }));
      await withChart(fixtures.adultTeeth({ 14: { conditions: [fixtures.conditionFor({ id: 'c1', condition: 'caries' })] } }));
      renderEncounter(full);
      await screen.findByTestId('odontogram');
      await user.click(document.querySelector('g[data-tooth-number="14"]') as unknown as Element);
      await screen.findByText('Tooth 14');
      expect(screen.queryByRole('button', { name: 'Treat' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Plan procedure' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Mark chart reviewed' })).toBeNull();
      expect(done('summary')).toBe(true);
    });

    // ---- 019: New perio exam from the Chart step ---------------------------------------------------------------
    it('starts a linked periodontal exam from the Periodontal chart section and opens it, without touching any step tick', async () => {
      const user = userEvent.setup();
      await withChart();
      vi.mocked(perioApi.create).mockReset().mockResolvedValue({ id: 'px1' } as never);
      renderPage(<ToastProvider><Encounter /></ToastProvider>, {
        route: '/encounters/e1',
        path: '/encounters/:id',
        user: full,
        extraRoutes: <Route path="/patients/:patientId/perio/:examId" element={<p>Perio exam page</p>} />,
      });
      await screen.findByTestId('odontogram');
      const chartTick = done('chart');
      await user.click(step('perio').getByRole('button', { name: 'New perio exam' }));
      expect(perioApi.create).toHaveBeenCalledWith('p1', { encounter_id: 'e1' });
      expect(await screen.findByText('Perio exam page')).toBeInTheDocument();
      expect(chartTick).toBe(false);
    });

    it('hides New perio exam on a completed visit and without perio_chart:write', async () => {
      await withChart();
      renderEncounter({ ...full, permissions: full.permissions.filter((p) => !p.startsWith('perio_chart')) });
      await screen.findByTestId('odontogram');
      expect(screen.queryByRole('button', { name: 'New perio exam' })).toBeNull();
      cleanup();
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'completed' }));
      renderEncounter(full);
      await screen.findByTestId('odontogram');
      expect(screen.queryByRole('button', { name: 'New perio exam' })).toBeNull();
    });

    // ---- US3: the summary ----------------------------------------------------------------------------------
    it('carries the follow-up card inside the Summary step', async () => {
      renderEncounter();
      await screen.findByText('Visit ENC-00001');
      const summary = document.getElementById('step-summary') as HTMLElement;
      expect(within(summary).getByLabelText('Follow-up needed')).toBeInTheDocument();
      expect(within(summary).getByText('Visit summary')).toBeInTheDocument();
    });

    it('warns "No diagnosis recorded" in the summary and still completes', async () => {
      renderEncounter();
      await screen.findByText('Visit ENC-00001');
      expect(within(document.getElementById('step-summary') as HTMLElement).getByText('No diagnosis recorded')).toBeInTheDocument();
    });

    it('Complete visit from the summary opens the same confirm and saves pending notes first', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.update).mockResolvedValue(detail({ clinical_notes: 'Deep caries on 14' }));
      vi.mocked(encountersApi.complete).mockResolvedValue(detail({ status: 'completed', clinical_notes: 'Deep caries on 14' }));
      renderEncounter();
      await typeNotes(user, 'Deep caries on 14');
      expect(within(document.getElementById('step-summary') as HTMLElement).getByText(/Unsaved notes will be saved/)).toBeInTheDocument();
      await user.click(within(document.getElementById('step-summary') as HTMLElement).getByRole('button', { name: 'Close visit' }));
      await user.click(screen.getByRole('button', { name: 'Confirm' }));
      await waitFor(() => expect(encountersApi.complete).toHaveBeenCalledWith('e1'));
      expect(vi.mocked(encountersApi.update).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(encountersApi.complete).mock.invocationCallOrder[0]);
    });

    it('recounts the recorded visit in the summary (procedures with the total)', async () => {
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ diagnoses: [finding()], procedures: [proc(), proc({ id: 'pr2', name: 'Scaling', total_price: '50.00' })] }));
      renderEncounter();
      await screen.findByText('Visit ENC-00001');
      const summary = within(document.getElementById('step-summary') as HTMLElement);
      expect(summary.getByText('Pulpitis')).toBeInTheDocument();
      expect(summary.getByText(/Scaling/)).toBeInTheDocument();
      expect(summary.getByText('SAR 150.00')).toBeInTheDocument();
      expect(summary.queryByText('No diagnosis recorded')).toBeNull();
    });

    it('warns when a needed follow-up has no booked appointment, from the patient appointments', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ follow_up_needed: true, follow_up_date: addDays(localToday(), 7) }));
      const patientsApi = await import('../../api/patients');
      const spy = vi.spyOn(patientsApi, 'appointments').mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
      renderEncounter(full);
      await screen.findByText('Visit ENC-00001');
      expect(await within(document.getElementById('step-summary') as HTMLElement).findByText(/no appointment is booked/)).toBeInTheDocument();
      expect(spy).toHaveBeenCalledWith('p1', { take: 20 });
      spy.mockRestore();
      void user;
    });

    it('lets an assistant record findings but keeps every other step and the summary read-only', async () => {
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ diagnoses: [finding()] }));
      renderEncounter(assistantUser);
      await screen.findByText('Visit ENC-00001');
      const summary = within(document.getElementById('step-summary') as HTMLElement);
      expect(summary.queryByRole('button', { name: 'Close visit' })).toBeNull();
      expect(summary.getByLabelText('Follow-up needed')).toBeDisabled();
      expect(summary.queryByRole('button', { name: 'Save Changes' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Mark chart reviewed' })).toBeNull();
      const manager = await openFindingManager('Signs and symptoms');
      expect(manager.getByRole('radio', { name: 'Symptom' })).toBeInTheDocument();
    });
  });

  // ---- 020 US2 (FR-010, FR-011, SC-002, SC-006): the intake inside the visit ----------------------------------
  describe('front-desk intake (020)', () => {
    const ticks = () => Array.from(document.querySelectorAll('[data-testid="step-bar"] [data-step]')).map((b) => `${b.getAttribute('data-step')}:${b.getAttribute('data-done') ?? 'false'}`);
    const warnings = () => (screen.queryByTestId('summary-warnings') ? within(screen.getByTestId('summary-warnings')).queryAllByRole('listitem').map((li) => li.textContent ?? '') : []);
    const intakeRow = () => step('summary').getByRole('button', { name: 'Go to step: Intake' }).parentElement as HTMLElement;

    it('shows the intake card inside the Diagnosis section (051), beside the complaint, loaded with the page', async () => {
      vi.mocked(intakeApi.getForEncounter).mockResolvedValue(intakeFixture());
      renderEncounter();
      await screen.findByText('Visit ENC-00001');
      // No click: the values are there as soon as the page has loaded (SC-002).
      expect(await step('diagnosis').findByText('120/80')).toBeInTheDocument();
      expect(intakeApi.getForEncounter).toHaveBeenCalledWith('e1');
      const headings = step('diagnosis').getAllByRole('heading').map((h) => h.textContent);
      // Owner's request 2026-11-23: the chief complaint first, the intake beside it.
      expect(headings.indexOf('Chief complaint')).toBe(0);
      expect(headings.indexOf('Vital signs')).toBeGreaterThan(0);
      expect(step('diagnosis').getByRole('button', { name: 'Edit intake' })).toBeInTheDocument();
      expect(intakeRow()).toHaveTextContent('BP 120/80 · Pulse 72');
    });

    it('saving an intake changes no step tick and adds no warning, and the summary row follows', async () => {
      const user = userEvent.setup();
      vi.mocked(intakeApi.saveForEncounter).mockResolvedValue(partialIntake({ appointment_id: null, encounter_id: 'e1', pulse: 64 }));
      renderEncounter();
      await screen.findByText('Visit ENC-00001');
      expect(await step('diagnosis').findByText('No intake recorded')).toBeInTheDocument();
      expect(intakeRow()).toHaveTextContent('None');
      const ticksBefore = ticks();
      const warningsBefore = warnings();
      expect(warningsBefore.join('|')).not.toMatch(/intake/i);

      await user.click(step('diagnosis').getByRole('button', { name: 'Record intake' }));
      const dialog = await screen.findByRole('dialog', { name: 'Record intake' });
      await user.type(within(dialog).getByLabelText('Pulse'), '64');
      await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(intakeApi.saveForEncounter).toHaveBeenCalledWith('e1', expect.objectContaining({ pulse: 64 })));

      expect(await step('diagnosis').findByText('64 bpm')).toBeInTheDocument();
      expect(intakeRow()).toHaveTextContent('Pulse 64');
      expect(ticks()).toEqual(ticksBefore);
      expect(warnings()).toEqual(warningsBefore);
      // The visit itself was not touched.
      expect(encountersApi.update).not.toHaveBeenCalled();
    });

    it('completes a visit that has no intake (SC-006)', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.complete).mockResolvedValue(detail({ status: 'completed' }));
      renderEncounter();
      await screen.findByText('Visit ENC-00001');
      expect(await step('diagnosis').findByText('No intake recorded')).toBeInTheDocument();
      await user.click(header().getByRole('button', { name: 'Close visit' }));
      await user.click(screen.getByRole('button', { name: 'Confirm' }));
      await waitFor(() => expect(encountersApi.complete).toHaveBeenCalledWith('e1'));
      // Completed: the intake is read-only.
      await waitFor(() => expect(step('diagnosis').queryByRole('button', { name: 'Record intake' })).toBeNull());
    });

    it('shows the intake read-only on a completed visit', async () => {
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'completed', end_time: '2026-10-04T09:30:00.000Z' }));
      vi.mocked(intakeApi.getForEncounter).mockResolvedValue(intakeFixture());
      renderEncounter();
      await screen.findByText('Visit ENC-00001');
      expect(await step('diagnosis').findByText('120/80')).toBeInTheDocument();
      expect(step('diagnosis').queryByRole('button', { name: 'Edit intake' })).toBeNull();
    });

    it('lets the assistant record the intake on an in-progress visit', async () => {
      renderEncounter(assistantUser);
      await screen.findByText('Visit ENC-00001');
      expect(await step('diagnosis').findByRole('button', { name: 'Record intake' })).toBeInTheDocument();
    });
  });
});

async function user_click_add_procedure() {
  const user = userEvent.setup();
  await user.click(await screen.findByText('Add procedure'));
}
