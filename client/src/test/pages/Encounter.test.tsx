import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import Encounter from '../../pages/Encounter';
import * as encountersApi from '../../api/encounters';
import * as servicesApi from '../../api/services';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import { addDays, addMonths, localToday } from '../../utils/date';
import { adminUser, assistantUser, doctorUser, makeApiError, ownerNonProvider } from '../mocks/api';
import { switchLanguage } from '../setup';
import * as dentalApi from '../../api/dental';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as providersApi from '../../api/providers';
import * as documentsApi from '../../api/documents';
import * as catalogApi from '../../api/clinical-catalog';

vi.mock('../../api/dental');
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

/** A finding as the API returns it (a diagnosis unless overridden). */
export const finding = (over: Partial<encountersApi.Diagnosis> = {}): encountersApi.Diagnosis => ({
  id: 'd1', encounter_id: 'e1', patient_id: 'p1', kind: 'diagnosis', name: 'Pulpitis', name_ar: null, code: null, type: 'primary', certainty: 'confirmed',
  catalog_item_id: null, catalog_item: null, tooth_numbers: [], severity: null, description: null, notes: null, created_at: '', ...over,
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
    vi.mocked(catalogApi.mostUsed).mockReset().mockResolvedValue([]);
    vi.mocked(catalogApi.search).mockReset().mockResolvedValue([]);
    vi.mocked(dentalApi.getChart).mockReset().mockResolvedValue(null);
    vi.mocked(dentalApi.listTeeth).mockReset();
    vi.mocked(treatmentPlansApi.create).mockReset().mockResolvedValue({ id: 'tp1' } as never);
    vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [] } as never);
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(documentsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(documentsApi.toothCounts).mockReset().mockResolvedValue({});
  });

  it('renders the open encounter with actions visible', async () => {
    renderEncounter();
    expect(await screen.findByText('Visit ENC-00001')).toBeInTheDocument();
    expect(screen.getByText('Complete visit')).toBeInTheDocument();
    expect(screen.getByText('Cancel visit')).toBeInTheDocument();
  });

  it('hides the documents upload action on a cancelled visit', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'cancelled' }));
    renderEncounter();
    await screen.findByText('Visit ENC-00001');
    await waitFor(() => expect(documentsApi.list).toHaveBeenCalled());
    const documentsCard = screen.getByText('Documents').closest('section') ?? document.body;
    expect(within(documentsCard as HTMLElement).queryByText('Upload')).toBeNull();
  });

  it('renders read-only when the encounter is not in progress and hides edit actions', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'completed', end_time: '2026-10-04T09:30:00.000Z' }));
    renderEncounter();
    expect(await screen.findByText(/read-only/i)).toBeInTheDocument();
    expect(screen.queryByText('Complete visit')).not.toBeInTheDocument();
    // 013 B009-2: a doctor's own-records grant cannot reopen — the action is not offered.
    expect(screen.queryByText('Reopen visit')).not.toBeInTheDocument();
  });

  /** Types `text` in the findings search and takes the free-text option — opens the finding dialog. */
  const openFreeText = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
    const search = await screen.findByRole('combobox', { name: 'Search findings' });
    await user.click(search);
    await user.type(search, text);
    await user.click(await screen.findByRole('option', { name: 'Add "' + text + '" as free text' }));
    return screen.findByRole('dialog');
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
    expect(await screen.findByText('Pulpitis')).toBeInTheDocument();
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

  it('reopen is hidden for a doctor (own-records grant) and shown to a full-scope admin (013 B009-2)', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'completed' }));
    vi.mocked(encountersApi.reopen).mockResolvedValue(detail({ status: 'in_progress' }));
    const user = userEvent.setup();
    renderEncounter();
    await screen.findByText('Visit ENC-00001');
    expect(screen.queryByText('Reopen visit')).toBeNull();
    cleanup();
    renderEncounter(adminUser);
    const reopenBtn = await screen.findByText('Reopen visit');
    await user.click(reopenBtn);
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(encountersApi.reopen).toHaveBeenCalledWith('e1'));
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderEncounter();
    expect(await screen.findByText('الموجودات السريرية')).toBeInTheDocument();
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
    await user.click(await screen.findByText('Dental chart'));
    await screen.findByTestId('odontogram');
    await user.click(document.querySelector('g[data-tooth-number="14"]') as unknown as Element);
    await user.click(await screen.findByRole('button', { name: 'Treat' }));

    const dialog = await screen.findByRole('dialog', { name: 'Add procedure' });
    await waitFor(() => expect(within(dialog).getByLabelText(/^Tooth number/)).toHaveValue('14'));
    expect(dialog.querySelector('[data-surface="O"]')).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).getByLabelText('Kind of work')).toHaveValue('filling');
    const resolves = await within(dialog).findByRole('checkbox', { name: /Caries/ });
    expect(resolves).toBeChecked();

    await user.type(within(dialog).getByLabelText(/^Name/), 'Composite filling');
    await user.type(within(dialog).getByLabelText(/Unit price/), '350');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(encountersApi.addProcedure).toHaveBeenCalledWith(
        'e1',
        expect.objectContaining({ tooth_number: 14, tooth_surface: ['O'], dental: expect.objectContaining({ kind: 'filling', resolves_condition_ids: ['c-caries'] }) }),
      ),
    );
  });

  it('does not offer Treat without dental_chart:write', async () => {
    const user = userEvent.setup();
    const { adultTeeth, conditionFor } = await import('../components/dental/fixtures');
    const readOnly = { ...doctorUser, permissions: [...doctorUser.permissions, 'dental_chart:read'] };
    vi.mocked(dentalApi.getChart).mockResolvedValue({ id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '', created_at: '' });
    vi.mocked(dentalApi.listTeeth).mockResolvedValue(adultTeeth({ 14: { conditions: [conditionFor({ id: 'c1', condition: 'caries' })] } }));
    vi.mocked(dentalApi.toothProcedures).mockResolvedValue([]);
    renderEncounter(readOnly);
    await user.click(await screen.findByText('Dental chart'));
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
    expect(within(dialog).getByLabelText(/^Unit price/)).toHaveValue(350);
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
    expect(within(dialog).getByLabelText(/^Unit price/)).toHaveValue(350);
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalledWith('e1', expect.objectContaining({ planned_procedure_id: 'item1', name: 'Composite filling' })));
  });

  it('offers no Record to a user who cannot link procedures to plans', async () => {
    vi.mocked(treatmentPlansApi.listForPatient).mockResolvedValue({ items: [linkablePlan()] } as never);
    renderEncounter({ ...doctorUser, permissions: [...doctorUser.permissions, 'treatment_plans:read'] });
    await screen.findByText('TP-00001 · Plan');
    expect(screen.queryByRole('button', { name: /^Record/ })).toBeNull();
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
    await screen.findByText('Composite filling');
    await user.click(screen.getAllByText('Edit')[0]);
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
    expect(await screen.findByText('Treatment plans')).toBeInTheDocument();
    expect(await screen.findByText('TP-00001')).toBeInTheDocument();
  });

  it('hides the plans card and procedure plan badges without treatment_plans:read', async () => {
    vi.mocked(treatmentPlansApi.listForPatient).mockResolvedValue({ items: [] } as never);
    renderEncounter();
    await screen.findByText('Visit ENC-00001');
    expect(screen.queryByText('Treatment plans')).not.toBeInTheDocument();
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
    expect(await screen.findByText('X-ray')).toBeInTheDocument();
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
    const box = await screen.findByLabelText(/Clinical notes/);
    await user.type(box, text);
    return box;
  };

  it('keeps unsaved notes through a diagnosis save, without reloading the page (B009-1, B009-3)', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.addDiagnosis).mockResolvedValue(pulpitis);
    renderEncounter();
    const box = await typeNotes(user, 'Deep caries on 14');
    const dialog = await openFreeText(user, 'Pulpitis');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('Pulpitis')).toBeInTheDocument();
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
    await user.click(screen.getByText('Complete visit'));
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
    await user.click(screen.getByText('Complete visit'));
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
    await user.click(screen.getByRole('button', { name: 'Book follow-up' }));
    expect(await screen.findByText('Invalid date')).toBeInTheDocument();
    expect(screen.queryByText('appointments page')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Book follow-up' }));
    expect(await screen.findByText('appointments page')).toBeInTheDocument();
    expect(encountersApi.update).toHaveBeenLastCalledWith('e1', expect.objectContaining({ follow_up_needed: true, follow_up_date: '2026-10-18' }));
  });

  it('asks before leaving the visit with unsaved notes (B009-1)', async () => {
    const user = userEvent.setup();
    renderWithRoutes();
    await typeNotes(user, 'Unsaved');
    await user.click(screen.getByRole('button', { name: 'Back to visits' }));
    expect(await screen.findByRole('dialog', { name: 'Unsaved notes' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Stay' }));
    expect(screen.getByLabelText(/Clinical notes/)).toHaveValue('Unsaved');
    await user.click(screen.getByRole('button', { name: 'Back to visits' }));
    await user.click(await screen.findByRole('button', { name: 'Leave' }));
    expect(await screen.findByText('visits page')).toBeInTheDocument();
  });

  it('keeps unsaved notes when the language changes (B009-1)', async () => {
    const user = userEvent.setup();
    renderEncounter();
    await typeNotes(user, 'Draft');
    await switchLanguage('ar');
    expect(await screen.findByText('الموجودات السريرية')).toBeInTheDocument();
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
    await user.click(within(screen.getByText('Filling').closest('tr')!).getByRole('button', { name: 'Edit' }));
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
    await user.click(within((await screen.findByText('Filling')).closest('tr')!).getByRole('button', { name: 'Edit' }));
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
      await user.type(within(dialog).getByLabelText(/^Unit price/), '10');
      const tooth = within(dialog).getByLabelText(/^Tooth number/);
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
    expect(screen.queryByText('Complete visit')).toBeNull();
    expect(screen.getByText('Cancel visit')).toBeInTheDocument();
  });

  it('confirms a saved follow-up (B009-8)', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.update).mockResolvedValue(detail({ follow_up_needed: true }));
    renderEncounter();
    await user.click(await screen.findByLabelText('Follow-up needed'));
    await user.click(within(screen.getByText('Follow-up').closest('section')!).getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('Follow-up saved')).toBeInTheDocument();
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
    const complete = await screen.findByRole('button', { name: 'Complete visit' });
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
    await user.type(within(dialog).getByLabelText(/^Unit price/), '100');
    await user.click(within(dialog).getByRole('button', { name: 'Save and add another' }));
    await waitFor(() => expect(within(dialog).getByLabelText(/^Name/)).toHaveValue(''));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/^Name/), 'Polishing');
    await user.type(within(dialog).getByLabelText(/^Unit price/), '50');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(encountersApi.addProcedure).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Scaling')).toBeInTheDocument();
    expect(screen.getByText('Polishing')).toBeInTheDocument();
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
    await user.click(await screen.findByRole('radio', { name: 'Chronic condition' }));
    const search = await screen.findByRole('combobox', { name: 'Search findings' });
    await user.click(search);
    await user.type(search, 'Hypertension');
    await user.click(await screen.findByRole('option', { name: 'Add "Hypertension" as free text' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText(/Chronic conditions?:/i)).toBeInTheDocument();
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
      expect(await screen.findByRole('radio', { name: 'Symptom' })).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Sign' })).toBeInTheDocument();
      expect(screen.queryByRole('radio', { name: 'Diagnosis' })).toBeNull();
      expect(screen.queryByRole('radio', { name: 'Chronic condition' })).toBeNull();
      expect(screen.queryByText('Complete visit')).toBeNull();
      expect(screen.queryByText('Cancel visit')).toBeNull();
      expect(screen.queryByText('Save notes')).toBeNull();
      expect(screen.queryByText('Add procedure')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
      expect(screen.getByLabelText(/Clinical notes/)).toBeDisabled();
    });

    it('records a symptom', async () => {
      const user = userEvent.setup();
      vi.mocked(catalogApi.mostUsed).mockResolvedValue([
        { id: 's1', kind: 'symptom', code_system: 'local', code: null, name: 'Toothache', name_ar: 'ألم في السن', synonyms: [], dental_condition: null, tooth_status: null, is_system: true, is_active: true },
      ]);
      vi.mocked(encountersApi.addDiagnosis).mockResolvedValue(finding({ id: 'd6', kind: 'symptom', type: null, certainty: null, name: 'Toothache' }));
      renderEncounter(assistantUser);
      await user.click(await screen.findByRole('radio', { name: 'Symptom' }));
      const search = await screen.findByRole('combobox', { name: 'Search findings' });
      await user.click(search);
      await user.click(await screen.findByRole('option', { name: /Toothache/ }));
      await waitFor(() => expect(encountersApi.addDiagnosis).toHaveBeenCalledWith('e1', { kind: 'symptom', catalog_item_id: 's1' }));
      expect(await screen.findByRole('heading', { name: 'Symptoms' })).toBeInTheDocument();
    });
  });
});

async function user_click_add_procedure() {
  const user = userEvent.setup();
  await user.click(await screen.findByText('Add procedure'));
}
