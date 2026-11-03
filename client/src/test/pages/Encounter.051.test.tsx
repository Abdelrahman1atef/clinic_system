import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Encounter from '../../pages/Encounter';
import * as encountersApi from '../../api/encounters';
import * as servicesApi from '../../api/services';
import * as catalogApi from '../../api/clinical-catalog';
import * as dentalApi from '../../api/dental';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as providersApi from '../../api/providers';
import * as documentsApi from '../../api/documents';
import * as perioApi from '../../api/perio';
import { intakeApi } from '../../api/intake';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import { adminUser, assistantUser, doctorUser } from '../mocks/api';
import { switchLanguage } from '../setup';

vi.mock('../../api/dental');
vi.mock('../../api/perio', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/perio')>()), create: vi.fn(), list: vi.fn() }));
vi.mock('../../api/clinical-catalog');
vi.mock('../../api/documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/documents')>()),
  list: vi.fn(), get: vi.fn(), fetchFile: vi.fn(), toothCounts: vi.fn(),
}));
vi.mock('../../api/treatment-plans', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/treatment-plans')>()), listForPatient: vi.fn() }));
vi.mock('../../api/providers', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/providers')>()), list: vi.fn() }));
vi.mock('../../api/encounters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/encounters')>()),
  get: vi.fn(), list: vi.fn(), update: vi.fn(), complete: vi.fn(), reopen: vi.fn(),
  addDiagnosis: vi.fn(), removeDiagnosis: vi.fn(), addProcedure: vi.fn(), updateProcedure: vi.fn(),
  findingSuggestions: vi.fn(async () => []),
}));
vi.mock('../../api/services', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/services')>()), list: vi.fn() }));
vi.mock('../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/intake')>();
  const fns = { getForAppointment: vi.fn(), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
});

const detail = (over: Partial<encountersApi.EncounterDetail> = {}): encountersApi.EncounterDetail => ({
  id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-10-28', start_time: '2026-10-28T09:00:00.000Z', end_time: null,
  status: 'in_progress', chief_complaint: 'Pain on 30', clinical_notes: null, examination_notes: null,
  follow_up_needed: false, follow_up_date: null, follow_up_notes: null, cancel_reason: null,
  patient: {
    id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', date_of_birth: null, gender: 'female', phone: '+966500000001',
    alerts: { allergies: null, chronic_conditions: null, current_medications: null, no_show_flag: false },
  },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', is_provider: true },
  appointment: null,
  diagnoses: [],
  procedures: [],
  services_need_diagnosis: false,
  earlier_diagnoses: [],
  ...over,
});

const finding = (over: Partial<encountersApi.Diagnosis> = {}): encountersApi.Diagnosis => ({
  id: 'd1', encounter_id: 'e1', patient_id: 'p1', kind: 'diagnosis', name: 'Apical periodontitis', name_ar: null, code: 'K04.5', type: 'primary',
  certainty: 'confirmed', catalog_item_id: null, catalog_item: null, tooth_numbers: [30], severity: null, description: null, notes: null, created_at: '', ...over,
});

const visitRow = (id: string): encountersApi.EncounterListItem => ({
  id, encounter_number: `ENC-${id}`, encounter_date: '2026-10-28T00:00:00.000Z', status: id === 'e1' ? 'in_progress' : 'completed', chief_complaint: 'Pain',
  follow_up_needed: false, follow_up_date: null, patient: { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali' },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' }, appointment: null, counts: { diagnoses: 1, procedures: 0 }, created_at: '', updated_at: '',
});

const savedProcedure = (input: encountersApi.ProcedureInput): encountersApi.Procedure => ({
  id: `pr-${input.tooth_number ?? 'x'}`, encounter_id: 'e1', patient_id: 'p1', service_id: null, provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
  name: input.name ?? '', description: null, tooth_number: input.tooth_number ?? null, tooth_surface: [], quantity: input.quantity ?? 1, unit_price: '100.00',
  discount: '0.00', total_price: '100.00', status: 'completed', treatment_plan_id: null, planned_procedure_id: null, notes: null, performed_at: '', dental: null,
  diagnosis_id: input.diagnosis_id ?? null,
});

const step = (id: string) => within(document.getElementById(`step-${id}`) as HTMLElement);
const stepButton = (id: string) => document.querySelector(`[data-testid="step-bar"] [data-step="${id}"]`) as HTMLElement;
const header = () => within(screen.getByTestId('visit-header'));

const renderVisit = (user: typeof doctorUser = doctorUser, route = '/encounters/e1') =>
  renderPage(<ToastProvider><Encounter /></ToastProvider>, { route, path: '/encounters/:id', user });

/**
 * 051 (MVP v1.49 §9 rules 16, 26–27, §8 rule 27; spec US2–US5, FR-004–FR-007, FR-015–FR-017): the visit page — one *Diagnosis*
 * section in the clinic's order, *Close visit*, the Services reminder, *Visits* counting this visit and services linked to a
 * diagnosis, one per tooth.
 */
describe('<Encounter> — the doctor’s visit flow (051)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(encountersApi.get).mockReset().mockResolvedValue(detail());
    vi.mocked(encountersApi.list).mockReset().mockResolvedValue({ items: [visitRow('e1'), visitRow('e0')], total: 2, skip: 0, take: 20 });
    vi.mocked(encountersApi.update).mockReset();
    vi.mocked(encountersApi.complete).mockReset();
    vi.mocked(encountersApi.addDiagnosis).mockReset();
    vi.mocked(encountersApi.addProcedure).mockReset().mockImplementation(async (_id, input) => savedProcedure(input));
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [] });
    vi.mocked(catalogApi.mostUsed).mockReset().mockResolvedValue([]);
    vi.mocked(catalogApi.search).mockReset().mockResolvedValue([]);
    vi.mocked(dentalApi.getChart).mockReset().mockResolvedValue(null);
    vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [] } as never);
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(documentsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(documentsApi.toothCounts).mockReset().mockResolvedValue({});
    vi.mocked(intakeApi.getForEncounter).mockReset().mockResolvedValue(null);
    vi.mocked(perioApi.list).mockReset().mockResolvedValue([]);
    Element.prototype.scrollIntoView = vi.fn();
  });

  describe('064 compact diagnosis', () => {
    it('places complaint, signs and diagnosis together before the notes', async () => {
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      const headings = step('diagnosis').getAllByRole('heading').map((heading) => heading.textContent);
      const titles = ['Intake', 'Chief complaint', 'Signs and symptoms', 'Diagnosis', 'Notes'];
      const positions = titles.map((title) => headings.indexOf(title));
      expect(positions.every((position) => position >= 0)).toBe(true);
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);
      const complaint = step('diagnosis').getByRole('heading', { name: 'Chief complaint' });
      const grid = complaint.closest('[data-layout="diagnosis-grid"]');
      expect(grid).toHaveClass('grid-cols-1', 'lg:grid-cols-3');
      expect(step('diagnosis').getByRole('textbox', { name: 'Chief complaint' })).toHaveValue('Pain on 30');
      expect(step('diagnosis').getByRole('button', { name: 'Save notes' })).toBeInTheDocument();
    });

    it('shows the patient number once while keeping the patient hub link', async () => {
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      expect(screen.getAllByText('P-00001', { exact: true })).toHaveLength(1);
      expect(screen.getByRole('link', { name: 'Sara Ali' })).toHaveAttribute('href', '/patients/p1?tab=visits');
    });

    it.each(['male', 'female'])('shows the existing patient figure for %s without a photo', async (gender) => {
      const encounter = detail();
      vi.mocked(encountersApi.get).mockResolvedValue({ ...encounter, patient: { ...encounter.patient, gender } });
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      const avatar = screen.getByRole('img', { name: 'Sara Ali' });
      expect(avatar.querySelector('svg')).not.toBeNull();
      expect(avatar.textContent).toBe('');
      expect(avatar).not.toHaveAttribute('src');
    });
  });

  describe('one Diagnosis section (US3, FR-005–FR-007)', () => {
    it('opens an open visit on Diagnosis: intake, complaint, signs and symptoms, notes, then the diagnoses', async () => {
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      expect(stepButton('diagnosis')).toHaveAttribute('aria-pressed', 'true');
      expect(stepButton('diagnosis')).toHaveTextContent('Diagnosis');
      const headings = step('diagnosis').getAllByRole('heading').map((h) => h.textContent);
      const order = ['Intake', 'Chief complaint', 'Signs and symptoms', 'Notes', 'Diagnosis'].map((title) => headings.indexOf(title));
      expect(order.every((at) => at >= 0)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      expect(step('diagnosis').getByRole('combobox', { name: 'Search signs and symptoms' })).toBeInTheDocument();
      expect(step('diagnosis').getByRole('combobox', { name: 'Search diagnoses' })).toBeInTheDocument();
      expect(step('diagnosis').getByRole('button', { name: 'Save notes' })).toBeInTheDocument();
      expect(document.getElementById('step-complaint')).toBeNull();
      expect(document.getElementById('step-findings')).toBeNull();
    });

    // Clinic feedback 2026-10-30: smaller fields side by side — less scrolling while recording.
    it('sets the complaint beside signs and symptoms and the notes beside the diagnoses, with two-line notes', async () => {
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      const grid = document.querySelector('#step-diagnosis [data-layout="diagnosis-grid"]') as HTMLElement;
      expect(grid).toHaveClass('lg:grid-cols-2');
      expect([...grid.children].map((cell) => cell.querySelector('h2')?.textContent)).toEqual(['Chief complaint', 'Signs and symptoms', 'Notes', 'Diagnosis']);
      for (const name of ['clinical_notes', 'examination_notes']) expect(document.querySelector(`textarea[name="${name}"]`)).toHaveAttribute('rows', '2');
    });

    it.each([['complaint'], ['findings']])('opens Diagnosis from an old ?panel=%s address', async (old) => {
      renderVisit(doctorUser, `/encounters/e1?panel=${old}`);
      await screen.findByText('Visit ENC-00001');
      expect(document.getElementById('step-diagnosis')).toHaveAttribute('data-panel-open', 'true');
    });

    it('marks Diagnosis for a diagnosis (not a symptom alone) and counts every finding', async () => {
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ diagnoses: [finding({ id: 's1', kind: 'symptom', type: null, certainty: null, name: 'Pain on biting' })] }));
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      expect(stepButton('diagnosis')).not.toHaveAttribute('data-done');
      expect(stepButton('diagnosis')).toHaveTextContent('1');
      expect(step('diagnosis').getByText('Pain on biting')).toBeInTheDocument();
    });

    it('lets an assistant write signs and symptoms only — the diagnosis card is read-only', async () => {
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ diagnoses: [finding()] }));
      renderVisit(assistantUser);
      await screen.findByText('Visit ENC-00001');
      expect(await step('diagnosis').findByRole('combobox', { name: 'Search signs and symptoms' })).toBeInTheDocument();
      expect(step('diagnosis').queryByRole('combobox', { name: 'Search diagnoses' })).toBeNull();
      expect(step('diagnosis').getByText('Apical periodontitis')).toBeInTheDocument();
    });
  });

  describe('Close visit (US2, FR-004)', () => {
    it('reads Close visit in the header and asks first, saying the case stays open unless Treatment finished is on', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.complete).mockResolvedValue(detail({ status: 'completed' }));
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      expect(header().queryByRole('button', { name: 'Complete visit' })).toBeNull();
      await user.click(header().getByRole('button', { name: 'Close visit' }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('Close this visit? It is completed and its invoice goes to reception.');
      expect(dialog).toHaveTextContent('Treatment finished');
      await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));
      await waitFor(() => expect(encountersApi.complete).toHaveBeenCalledWith('e1'));
    });

    it('reads «إغلاق الزيارة» in Arabic', async () => {
      await switchLanguage('ar');
      renderVisit();
      // The page loads first (its header appears once the visit is read).
      const bar = within(await screen.findByTestId('visit-header'));
      expect(await bar.findByRole('button', { name: 'إغلاق الزيارة' })).toBeInTheDocument();
    });

    it("offers Reopen to the visit's own doctor and to the Owner or Admin — not to another doctor (059)", async () => {
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'completed' }));
      const own = renderVisit();
      expect(await screen.findByRole('button', { name: 'Reopen visit' })).toBeInTheDocument();
      own.unmount();
      const other = renderVisit({ ...doctorUser, id: 'u9' });
      await screen.findByText('Visit ENC-00001');
      expect(screen.queryByRole('button', { name: 'Reopen visit' })).toBeNull();
      other.unmount();
      renderVisit(adminUser);
      expect(await screen.findByRole('button', { name: 'Reopen visit' })).toBeInTheDocument();
    });
  });

  describe('Services and diagnoses (US4, FR-015, FR-016)', () => {
    it('reminds on Services while the visit has no diagnosis — a note when optional, a warning when required — with Open Diagnosis', async () => {
      const user = userEvent.setup();
      const { unmount } = renderVisit();
      await screen.findByText('Visit ENC-00001');
      const reminder = within(step('procedures').getByTestId('services-diagnosis-reminder'));
      expect(reminder.getByText(/This visit has no diagnosis yet/)).toBeInTheDocument();
      await user.click(reminder.getByRole('button', { name: 'Open Diagnosis' }));
      expect(document.getElementById('step-diagnosis')).toHaveAttribute('data-panel-open', 'true');
      unmount();

      vi.mocked(encountersApi.get).mockResolvedValue(detail({ services_need_diagnosis: true }));
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      expect(step('procedures').getByText(/Record a diagnosis first/)).toBeInTheDocument();
    });

    it('drops the reminder once the visit has a diagnosis', async () => {
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ diagnoses: [finding()] }));
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      expect(step('procedures').queryByTestId('services-diagnosis-reminder')).toBeNull();
    });

    it('pre-picks the diagnosis of the tooth and saves one service per tooth, quantity 1 each, all linked to it', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.get).mockResolvedValue(
        detail({ diagnoses: [finding(), finding({ id: 'd2', name: 'Gingivitis', code: 'K05.1', type: 'secondary', tooth_numbers: [] })] })
      );
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      await user.click(step('procedures').getByRole('button', { name: 'Add procedure' }));
      const dialog = within(await screen.findByRole('dialog'));
      // Two diagnoses and no tooth yet: nothing is guessed.
      expect(dialog.getByLabelText(/^For diagnosis/)).toHaveValue('');
      await user.type(dialog.getByLabelText(/^Name/), 'Root canal');
      await user.type(dialog.getByLabelText(/^Unit price/), '100');
      await user.type(dialog.getByLabelText(/^Tooth numbers/), '30, 31');
      expect(dialog.getByLabelText(/^For diagnosis/)).toHaveValue('d1');
      expect(dialog.getByLabelText(/^Quantity/)).toHaveValue('2 (one per tooth)');
      await user.click(dialog.getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalledTimes(2));
      const inputs = vi.mocked(encountersApi.addProcedure).mock.calls.map(([, input]) => input);
      expect(inputs.map((i) => [i.tooth_number, i.quantity, i.diagnosis_id])).toEqual([[30, 1, 'd1'], [31, 1, 'd1']]);
    });

    it('offers an earlier visit’s diagnosis (a later stage of the same work) and links it', async () => {
      const user = userEvent.setup();
      const earlier: encountersApi.EarlierDiagnosis = {
        id: 'd7', code: 'K04.02', name: 'Irreversible pulpitis', name_ar: null, tooth_numbers: [30], encounter_id: 'e0', encounter_number: 'ENC-00007',
        encounter_date: '2026-10-01T00:00:00.000Z',
      };
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ earlier_diagnoses: [earlier] }));
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      await user.click(step('procedures').getByRole('button', { name: 'Add procedure' }));
      const dialog = within(await screen.findByRole('dialog'));
      const select = dialog.getByLabelText(/^For diagnosis/) as HTMLSelectElement;
      expect(select).toHaveValue('d7');
      expect(within(select).getByRole('option', { name: /Irreversible pulpitis.*ENC-00007/ })).toBeInTheDocument();
      expect(within(select).getByRole('group', { name: 'Earlier visits' })).toBeInTheDocument();
      await user.type(dialog.getByLabelText(/^Name/), 'Root canal, stage 2');
      await user.type(dialog.getByLabelText(/^Unit price/), '100');
      await user.click(dialog.getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalledWith('e1', expect.objectContaining({ diagnosis_id: 'd7' })));
    });

    it('with Services need a diagnosis on, refuses a service without one, and records one in place', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ services_need_diagnosis: true }));
      vi.mocked(encountersApi.addDiagnosis).mockResolvedValue(finding({ id: 'd9', name: 'Abscess', code: null, tooth_numbers: [] }));
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      await user.click(step('procedures').getByRole('button', { name: 'Add procedure' }));
      const dialog = within(await screen.findByRole('dialog'));
      await user.type(dialog.getByLabelText(/^Name/), 'Drainage');
      await user.type(dialog.getByLabelText(/^Unit price/), '100');
      await user.click(dialog.getByRole('button', { name: 'Save Changes' }));
      expect(await dialog.findByText(/Choose the diagnosis this service treats/)).toBeInTheDocument();
      expect(encountersApi.addProcedure).not.toHaveBeenCalled();

      const add = dialog.getByRole('combobox', { name: 'Add diagnosis' });
      await user.click(add);
      await user.type(add, 'Abscess');
      await user.click(await screen.findByRole('option', { name: 'Add "Abscess" as free text' }));
      await waitFor(() => expect(encountersApi.addDiagnosis).toHaveBeenCalledWith('e1', { name: 'Abscess', kind: 'diagnosis', type: 'primary' }));
      expect(await dialog.findByLabelText(/^For diagnosis/)).toHaveValue('d9');
      await user.click(dialog.getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalledWith('e1', expect.objectContaining({ diagnosis_id: 'd9' })));
      // The new diagnosis is on the visit too.
      expect(step('diagnosis').getByText('Abscess')).toBeInTheDocument();
    });
  });

  describe('Visits (US5, FR-017)', () => {
    it('names the section Visits and counts every visit the reader may see, this one included', async () => {
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      await waitFor(() => expect(stepButton('history')).toHaveTextContent('2'));
      expect(stepButton('history')).toHaveTextContent('Visits');
      expect(await step('history').findByText('This visit')).toBeInTheDocument();
      expect(step('history').getByRole('button', { name: 'Add photo or X-ray to ENC-e0' })).toBeInTheDocument();
    });
  });
});
