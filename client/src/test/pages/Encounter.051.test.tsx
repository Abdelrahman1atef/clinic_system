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
import * as patientsApi from '../../api/patients';
import * as coverageApi from '../../api/coverage';
import * as imagesApi from '../../api/images';
import { intakeApi } from '../../api/intake';
import { clearImageCache } from '../../components/imageStore';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import { adminUser, assistantUser, doctorUser, makeApiError } from '../mocks/api';
import { switchLanguage } from '../setup';
import { intake as intakeFixture } from '../components/intake/fixtures';

vi.mock('../../api/images', () => ({ fetchImage: vi.fn() }));
vi.mock('../../api/patients', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/patients')>()), get: vi.fn(), update: vi.fn(),
}));
vi.mock('../../api/coverage', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/coverage')>()), get: vi.fn() }));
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

/** 064: the patient's current coverage as `GET /patients/:id/coverage` answers (an insurance one unless overridden). */
const coverage = (over: Partial<coverageApi.Coverage> = {}): coverageApi.Coverage => ({
  id: 'c1', patient_id: 'p1', file_type: 'insurance', discount_pct: null,
  insurance_company: { id: 'ic1', name: 'Gulf Health', name_ar: 'الخليج الصحي', is_active: true },
  insurance_class: 'VIP', policy_number: 'POL-7788', policy_name: 'Gold family', member_number: 'MEM-1234', card_expiry: '2099-12-31',
  copay_pct: 20, medication_copay_pct: 30, is_current: true, valid_from: '2026-01-01', valid_to: null,
  recorded_by: { id: 'u3', name: 'Rana Reception', name_ar: null }, status: 'valid', created_at: '2026-01-01T08:00:00.000Z',
  ...over,
});

const withGender = (gender: string | null) => {
  const encounter = detail();
  return { ...encounter, patient: { ...encounter.patient, gender } };
};
/** Reads visits but not patients: no photo or coverage may be requested. */
const withoutPatientsRead = { ...doctorUser, permissions: doctorUser.permissions.filter((p) => p !== 'patients:read') };

const step = (id: string) => within(document.getElementById(`step-${id}`) as HTMLElement);
const openFindingsManager = async (title: string) => {
  const card = step('diagnosis').getByRole('heading', { name: title, level: 2 }).closest('[data-section="findings"]') as HTMLElement;
  await userEvent.click(within(card).getByRole('button', { name: /^(Manage|Add)$/ }));
  return within(await screen.findByRole('dialog', { name: title }));
};
const fileType = () => screen.getByTestId('visit-file-type');
const visitCard = () => within(screen.getByRole('region', { name: 'This visit' }));
const patientCard = () => within(screen.getByRole('region', { name: 'Patient' }));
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
    vi.mocked(patientsApi.get).mockReset().mockResolvedValue({ id: 'p1', photo_url: null } as never);
    vi.mocked(coverageApi.get).mockReset().mockResolvedValue(null);
    clearImageCache();
    vi.mocked(imagesApi.fetchImage).mockReset().mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
    let photos = 0;
    URL.createObjectURL = vi.fn(() => `blob:photo-${++photos}`);
    URL.revokeObjectURL = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();
  });

  describe('064 compact diagnosis', () => {
    it('places the complaint, signs and diagnosis in one row before the intake and notes', async () => {
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      const headings = step('diagnosis').getAllByRole('heading').map((heading) => heading.textContent);
      const titles = ['Chief complaint', 'Signs and symptoms', 'Diagnosis', 'Vital signs', 'Chronic conditions', 'Allergies', 'Notes'];
      const positions = titles.map((title) => headings.indexOf(title));
      expect(positions.every((position) => position >= 0)).toBe(true);
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);
      const complaint = step('diagnosis').getByRole('heading', { name: 'Chief complaint' });
      expect(complaint.closest('[data-layout="diagnosis-grid"]')).toHaveClass('grid-cols-1', 'lg:grid-cols-3');
      const signs = step('diagnosis').getByRole('heading', { name: 'Signs and symptoms' });
      expect(signs.closest('[data-layout="diagnosis-grid"]')).toHaveClass('grid-cols-1', 'lg:grid-cols-3');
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

    it.each([['other'], [null]])('shows the initials, not a figure, for gender %s without a photo', async (gender) => {
      vi.mocked(encountersApi.get).mockResolvedValue(withGender(gender));
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      const avatar = screen.getByRole('img', { name: 'Sara Ali' });
      expect(avatar).toHaveTextContent('SA');
      expect(avatar.querySelector('svg')).toBeNull();
    });

    describe('patient and visit cards', () => {
      it('shows the stored photo once, through the authorized image loader', async () => {
        vi.mocked(patientsApi.get).mockResolvedValue({ id: 'p1', photo_url: '/patients/p1/photo?v=abc' } as never);
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        await waitFor(() => expect(screen.getByRole('img', { name: 'Sara Ali' })).toHaveAttribute('src', 'blob:photo-1'));
        expect(imagesApi.fetchImage).toHaveBeenCalledWith('/patients/p1/photo?v=abc');
        expect(patientsApi.get).toHaveBeenCalledWith('p1');
        expect(screen.getAllByRole('img', { name: 'Sara Ali' })).toHaveLength(1);
        expect(patientCard().getByRole('img', { name: 'Sara Ali' })).toBeInTheDocument();
      });

      it('falls back to the gender figure when the stored photo cannot be read, and when the patient read fails', async () => {
        vi.mocked(patientsApi.get).mockResolvedValue({ id: 'p1', photo_url: '/patients/p1/photo?v=abc' } as never);
        vi.mocked(imagesApi.fetchImage).mockRejectedValue(makeApiError(404, 'The patient has no photo'));
        const { unmount } = renderVisit();
        await screen.findByText('Visit ENC-00001');
        await waitFor(() => expect(imagesApi.fetchImage).toHaveBeenCalled());
        const avatar = screen.getByRole('img', { name: 'Sara Ali' });
        expect(avatar.querySelector('svg')).not.toBeNull();
        expect(avatar).not.toHaveAttribute('src');
        unmount();

        vi.mocked(patientsApi.get).mockRejectedValue(makeApiError(500, 'Server error'));
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        await waitFor(() => expect(patientsApi.get).toHaveBeenCalledTimes(2));
        expect(screen.getByRole('img', { name: 'Sara Ali' }).querySelector('svg')).not.toBeNull();
      });

      it('holds identity once in the patient card: name to the hub, file number, phone, gender; no age without a birth date', async () => {
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        expect(patientCard().getByRole('link', { name: 'Sara Ali' })).toHaveAttribute('href', '/patients/p1?tab=visits');
        expect(patientCard().getByText('P-00001')).toBeInTheDocument();
        expect(patientCard().getByText('+966500000001')).toBeInTheDocument();
        expect(patientCard().getByText('Female')).toBeInTheDocument();
        expect(patientCard().queryByText('Age')).toBeNull();
        expect(screen.getAllByText('+966500000001')).toHaveLength(1);
        expect(screen.getAllByText('Female')).toHaveLength(1);
      });

      it('keeps the date, provider, appointment and consultation category in the visit card, apart from the file type', async () => {
        vi.mocked(encountersApi.get).mockResolvedValue(
          detail({ visit_category: 'follow_up', appointment: { id: 'a1', appointment_number: 'APT-00009', status: 'in_progress', date: '2026-10-28', start_time: '09:00' } })
        );
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        expect(visitCard().getByText('Visit type').nextElementSibling).toHaveTextContent('Follow-up');
        expect(visitCard().getByText('Dina Doctor')).toBeInTheDocument();
        expect(visitCard().getByRole('button', { name: 'Open appointment APT-00009' })).toBeInTheDocument();
        // The financial file type is its own, separately labelled line.
        expect(await within(fileType()).findByText('Cash')).toBeInTheDocument();
        expect(within(fileType()).getByText('File type')).toBeInTheDocument();
        expect(visitCard().getAllByText('Follow-up')).toHaveLength(1);
      });

      it('keeps the visit actions and their permission checks in the visit card', async () => {
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        const actions = within(screen.getByTestId('visit-actions'));
        expect(actions.getByRole('button', { name: 'Cancel visit' })).toBeInTheDocument();
        expect(actions.getByRole('checkbox', { name: 'Treatment finished' })).toBeInTheDocument();
        expect(visitCard().getByTestId('visit-actions')).toBe(screen.getByTestId('visit-actions'));
      });
    });

    describe('financial file type (coverage)', () => {
      it('reads a successful null coverage as Cash, with no policy action', async () => {
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        expect(await within(fileType()).findByText('Cash')).toBeInTheDocument();
        expect(fileType()).toHaveAttribute('data-state', 'ready');
        expect(screen.queryByRole('button', { name: 'Insurance details' })).toBeNull();
        expect(coverageApi.get).toHaveBeenCalledWith('p1');
      });

      it('shows a discount with its recorded percentage, no company name and no policy action', async () => {
        vi.mocked(coverageApi.get).mockResolvedValue(coverage({ file_type: 'discount', discount_pct: 12.5, insurance_company: null, policy_number: null }));
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        expect(await within(fileType()).findByText('Discount 12.5%')).toBeInTheDocument();
        expect(within(fileType()).queryByText('Cash')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Insurance details' })).toBeNull();
      });

      it('shows insurance with its company and status, and the policy opens read-only in one click and closes in one', async () => {
        const user = userEvent.setup();
        vi.mocked(coverageApi.get).mockResolvedValue(coverage());
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        expect(await within(fileType()).findByText('Insurance · Gulf Health')).toBeInTheDocument();
        expect(within(fileType()).getByText('Valid')).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).toBeNull();

        await user.click(within(fileType()).getByRole('button', { name: 'Insurance details' }));
        const dialog = within(await screen.findByRole('dialog', { name: 'Insurance details' }));
        for (const value of ['Gulf Health', 'VIP', 'Gold family', 'POL-7788', 'MEM-1234', '20%', '30%']) expect(dialog.getByText(value)).toBeInTheDocument();
        expect(dialog.getByTestId('policy-expiry')).toHaveAttribute('data-status', 'valid');
        // Read only: no field, no save.
        expect(dialog.queryByRole('textbox')).toBeNull();
        expect(dialog.queryByRole('button', { name: /^Save/ })).toBeNull();

        await user.click(dialog.getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        // Nothing was written or read again by opening and closing.
        expect(encountersApi.update).not.toHaveBeenCalled();
        expect(coverageApi.get).toHaveBeenCalledTimes(1);
      });

      it('keeps an expired card inspectable with its warning', async () => {
        const user = userEvent.setup();
        vi.mocked(coverageApi.get).mockResolvedValue(coverage({ card_expiry: '2026-01-31', status: 'expired' }));
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        expect(await within(fileType()).findByText('Expired')).toBeInTheDocument();
        await user.click(within(fileType()).getByRole('button', { name: 'Insurance details' }));
        const dialog = within(await screen.findByRole('dialog', { name: 'Insurance details' }));
        expect(dialog.getByRole('alert')).toHaveTextContent(/The insurance card expired on/);
        expect(dialog.getByTestId('policy-expiry')).toHaveAttribute('data-status', 'expired');
        expect(dialog.getByText('POL-7788')).toBeInTheDocument();
      });

      it('shows a dash for each policy detail that was not recorded', async () => {
        const user = userEvent.setup();
        vi.mocked(coverageApi.get).mockResolvedValue(coverage({ insurance_class: null, policy_name: null, policy_number: null, member_number: null, card_expiry: null, copay_pct: null, medication_copay_pct: null }));
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        await user.click(await within(fileType()).findByRole('button', { name: 'Insurance details' }));
        const details = within(await screen.findByTestId('policy-details'));
        expect(details.getAllByText('—')).toHaveLength(7);
      });

      it('reads the company in Arabic in the Arabic interface', async () => {
        await switchLanguage('ar');
        vi.mocked(coverageApi.get).mockResolvedValue(coverage());
        renderVisit();
        expect(await screen.findByText('الخليج الصحي', { exact: false })).toBeInTheDocument();
      });

      it('requests no patient, photo or coverage and offers no policy without Patients Read, keeping the identity of the visit', async () => {
        renderVisit(withoutPatientsRead);
        await screen.findByText('Visit ENC-00001');
        expect(patientsApi.get).not.toHaveBeenCalled();
        expect(coverageApi.get).not.toHaveBeenCalled();
        expect(imagesApi.fetchImage).not.toHaveBeenCalled();
        expect(screen.queryByTestId('visit-file-type')).toBeNull();
        expect(screen.queryByText('Cash')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Insurance details' })).toBeNull();
        expect(patientCard().getByRole('link', { name: 'Sara Ali' })).toBeInTheDocument();
        expect(patientCard().getByText('Female')).toBeInTheDocument();
        expect(screen.getByRole('img', { name: 'Sara Ali' }).querySelector('svg')).not.toBeNull();
      });

      it('shows a loading state, never Cash, while the coverage is being read', async () => {
        vi.mocked(coverageApi.get).mockReturnValue(new Promise<coverageApi.Coverage | null>(() => undefined));
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        await waitFor(() => expect(coverageApi.get).toHaveBeenCalled());
        expect(fileType()).toHaveAttribute('data-state', 'loading');
        expect(within(fileType()).queryByText('Cash')).toBeNull();
        expect(within(fileType()).queryByText('File type could not be loaded')).toBeNull();
      });

      it('says the file type is unavailable when the read fails - never Cash - and Retry reads it again', async () => {
        const user = userEvent.setup();
        vi.mocked(coverageApi.get).mockRejectedValueOnce(makeApiError(500, 'Server error')).mockResolvedValue(coverage({ file_type: 'discount', discount_pct: 10, insurance_company: null }));
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        expect(await within(fileType()).findByText('File type could not be loaded')).toBeInTheDocument();
        expect(fileType()).toHaveAttribute('data-state', 'error');
        expect(within(fileType()).queryByText('Cash')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Insurance details' })).toBeNull();

        await user.click(within(fileType()).getByRole('button', { name: 'Retry' }));
        expect(await within(fileType()).findByText('Discount 10%')).toBeInTheDocument();
        expect(coverageApi.get).toHaveBeenCalledTimes(2);
      });

      it('treats a forbidden read like a failed one', async () => {
        vi.mocked(coverageApi.get).mockRejectedValue(makeApiError(403, 'Forbidden'));
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        expect(await within(fileType()).findByText('File type could not be loaded')).toBeInTheDocument();
        expect(screen.queryByText('Cash')).toBeNull();
      });

      it('does not touch billing: the Services section carries no file type of its own', async () => {
        vi.mocked(coverageApi.get).mockResolvedValue(coverage());
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        await within(fileType()).findByText('Insurance · Gulf Health');
        expect(step('procedures').queryByText('Insurance · Gulf Health')).toBeNull();
      });
    });

    describe('the strip keeps the clinical context only', () => {
      const alerts = { allergies: 'Penicillin', chronic_conditions: 'Asthma', current_medications: 'Metformin', medical_notes: 'On warfarin', no_show_flag: true };

      it('keeps the alerts, medical notes, no-show and incomplete markers, and repeats no identity, appointment or intake', async () => {
        const encounter = detail({ appointment: { id: 'a1', appointment_number: 'APT-00009', status: 'in_progress', date: '2026-10-28', start_time: '09:00' } });
        vi.mocked(encountersApi.get).mockResolvedValue({ ...encounter, patient: { ...encounter.patient, alerts } });
        vi.mocked(intakeApi.getForEncounter).mockResolvedValue(intakeFixture());
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        const strip = within(screen.getByTestId('patient-strip'));
        for (const text of ['Allergies: Penicillin', 'Chronic conditions: Asthma', 'Current medications: Metformin', 'Medical notes: On warfarin', 'Repeated no-shows', 'Incomplete']) {
          expect(strip.getByText(text)).toBeInTheDocument();
        }
        expect(strip.queryByText('P-00001')).toBeNull();
        expect(strip.queryByRole('link')).toBeNull();
        expect(strip.queryByRole('button')).toBeNull();
        // The intake is read once, in its card - not summarised again in the header.
        expect(await step('diagnosis').findByText('120/80')).toBeInTheDocument();
        expect(strip.queryByText(/BP 120\/80/)).toBeNull();
        expect(strip.queryByText('No intake')).toBeNull();
        expect(screen.getAllByText('Allergies: Penicillin')).toHaveLength(1);
      });

      it('keeps the read-only notice of a finished visit', async () => {
        const encounter = detail({ status: 'completed' });
        vi.mocked(encountersApi.get).mockResolvedValue({ ...encounter, patient: { ...encounter.patient, date_of_birth: '1990-02-01' } });
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        expect(within(screen.getByTestId('patient-strip')).getByText('This visit is Completed and read-only.')).toBeInTheDocument();
      });

      it('draws no strip for a complete patient without alerts on an open visit', async () => {
        const encounter = detail();
        vi.mocked(encountersApi.get).mockResolvedValue({ ...encounter, patient: { ...encounter.patient, date_of_birth: '1990-02-01' } });
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        expect(screen.queryByTestId('patient-strip')).toBeNull();
      });
    });

    describe('compact intake', () => {
      it('shows the values with units and BMI below the cards, with the notes and recorder behind one disclosure', async () => {
        const user = userEvent.setup();
        vi.mocked(intakeApi.getForEncounter).mockResolvedValue(intakeFixture());
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        expect(await step('diagnosis').findByText('120/80')).toBeInTheDocument();
        expect(step('diagnosis').getByText('72 bpm')).toBeInTheDocument();
        expect(step('diagnosis').getByText('Body-mass index').nextElementSibling).toHaveTextContent('25.2');
        expect(step('diagnosis').queryByText('Calm, no complaints')).toBeNull();
        expect(step('diagnosis').queryByText(/^Recorded by/)).toBeNull();

        const toggle = step('diagnosis').getByRole('button', { name: 'Show notes and details' });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await user.click(toggle);
        expect(step('diagnosis').getByText('Calm, no complaints')).toBeInTheDocument();
        expect(step('diagnosis').getByText(/^Recorded by Rana Reception, /)).toBeInTheDocument();
        expect(step('diagnosis').getByRole('button', { name: 'Hide notes and details' })).toHaveAttribute('aria-expanded', 'true');
        // One loader and one editor.
        expect(intakeApi.getForEncounter).toHaveBeenCalledTimes(1);
        expect(step('diagnosis').getAllByRole('button', { name: 'Edit intake' })).toHaveLength(1);
      });

      it('keeps Record intake for an assistant and a read-only reading on a finished visit', async () => {
        const { unmount } = renderVisit(assistantUser);
        await screen.findByText('Visit ENC-00001');
        expect(await step('diagnosis').findByRole('button', { name: 'Record intake' })).toBeInTheDocument();
        unmount();

        vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'completed' }));
        vi.mocked(intakeApi.getForEncounter).mockResolvedValue(intakeFixture());
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        expect(await step('diagnosis').findByText('120/80')).toBeInTheDocument();
        expect(step('diagnosis').queryByRole('button', { name: 'Edit intake' })).toBeNull();
      });
    });

    describe('consultation layout', () => {
      it('puts the three primary fields together and the notes in a row below', async () => {
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        const grid = document.querySelector('#step-diagnosis [data-layout="diagnosis-grid"]') as HTMLElement;
        expect(grid).toHaveClass('grid-cols-1', 'lg:grid-cols-3');
        expect([...grid.children].map((cell) => cell.querySelector('h2')?.textContent)).toEqual(['Chief complaint', 'Signs and symptoms', 'Diagnosis']);
        for (const cell of [...grid.children]) expect(cell).toHaveClass('min-w-0');
        const clinicalContext = document.querySelector('#step-diagnosis [data-layout="clinical-context"]') as HTMLElement;
        expect(clinicalContext).toHaveClass('grid-cols-1', 'lg:grid-cols-3');
        expect([...clinicalContext.children].map((cell) => cell.querySelector('h2')?.textContent))
          .toEqual(['Vital signs', 'Chronic conditions', 'Allergies']);
        const notes = document.querySelector('#step-diagnosis [data-layout="notes-row"]') as HTMLElement;
        expect(grid.contains(notes)).toBe(false);
        expect(grid.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(notes.querySelector('h2')).toHaveTextContent('Notes');
        // Clinical beside examination notes when space permits; one Save notes for the section.
        const fields = notes.querySelector('[data-layout="notes-fields"]') as HTMLElement;
        expect(fields).toHaveClass('grid-cols-1', 'lg:grid-cols-2');
        expect(fields.querySelector('textarea[name="clinical_notes"]')).not.toBeNull();
        expect(fields.querySelector('textarea[name="examination_notes"]')).not.toBeNull();
        expect(step('diagnosis').getAllByRole('button', { name: 'Save notes' })).toHaveLength(1);
        expect(within(notes).getByRole('button', { name: 'Save notes' })).toBeInTheDocument();
      });

      it('lets an assistant record signs and symptoms only: the notes and the complaint stay read-only', async () => {
        renderVisit(assistantUser);
        await screen.findByText('Visit ENC-00001');
        const manager = await openFindingsManager('Signs and symptoms');
        expect(manager.getByRole('combobox', { name: 'Search signs and symptoms' })).toBeInTheDocument();
        expect(manager.queryByRole('combobox', { name: 'Search diagnoses' })).toBeNull();
        for (const name of ['chief_complaint', 'clinical_notes', 'examination_notes']) expect(document.querySelector(`textarea[name="${name}"]`)).toBeDisabled();
        expect(step('diagnosis').queryByRole('button', { name: 'Save notes' })).toBeNull();
      });

      it('saves allergies against the current patient version without dropping visit details', async () => {
        const patient: patientsApi.Patient = {
          id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001',
          status: 'active', allergies: [], updated_at: '2026-11-27T09:00:00.000Z', photo_url: null,
        };
        vi.mocked(patientsApi.get).mockResolvedValue(patient);
        vi.mocked(patientsApi.update).mockResolvedValue({ ...patient, allergies: ['Latex'] });
        const user = userEvent.setup();
        renderVisit(adminUser);
        await screen.findByText('Visit ENC-00001');
        const notes = step('diagnosis').getByRole('textbox', { name: 'Visit details' });
        await user.type(notes, 'Unsaved details');
        await user.click(step('diagnosis').getByRole('button', { name: 'Edit' }));
        const dialog = within(await screen.findByRole('dialog', { name: 'Allergies' }));
        await user.type(dialog.getByRole('combobox', { name: 'Allergies' }), 'Latex');
        await user.click(await dialog.findByText('Add "Latex"'));
        await user.click(dialog.getByRole('button', { name: 'Save Changes' }));
        expect(patientsApi.update).toHaveBeenCalledWith('p1', { allergies: ['Latex'], expected_updated_at: patient.updated_at });
        expect(notes).toHaveValue('Unsaved details');
      });

      it('keeps the notes read-only with the current controls on a completed visit', async () => {
        vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'completed' }));
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        for (const name of ['chief_complaint', 'clinical_notes', 'examination_notes']) expect(document.querySelector(`textarea[name="${name}"]`)).toBeDisabled();
        expect(step('diagnosis').queryByRole('button', { name: 'Save notes' })).toBeNull();
      });

      it('keeps typed text through a panel switch and a language switch, and saves it with the one Save notes', async () => {
        const user = userEvent.setup();
        vi.mocked(encountersApi.update).mockResolvedValue(detail({ chief_complaint: 'Pain on 30 and 31', clinical_notes: 'Percussion positive' }));
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        const complaint = step('diagnosis').getByRole('textbox', { name: 'Chief complaint' });
        await user.type(complaint, ' and 31');
        await user.type(document.querySelector('textarea[name="clinical_notes"]') as HTMLElement, 'Percussion positive');

        await user.click(stepButton('procedures'));
        await user.click(stepButton('diagnosis'));
        expect(document.querySelector('textarea[name="chief_complaint"]')).toHaveValue('Pain on 30 and 31');
        expect(document.querySelector('textarea[name="clinical_notes"]')).toHaveValue('Percussion positive');

        await switchLanguage('ar');
        expect(document.querySelector('textarea[name="chief_complaint"]')).toHaveValue('Pain on 30 and 31');
        expect(document.querySelector('textarea[name="clinical_notes"]')).toHaveValue('Percussion positive');
        await switchLanguage('en');

        await user.click(step('diagnosis').getByRole('button', { name: 'Save notes' }));
        await waitFor(() =>
          expect(encountersApi.update).toHaveBeenCalledWith('e1', expect.objectContaining({ chief_complaint: 'Pain on 30 and 31', clinical_notes: 'Percussion positive' }))
        );
      });
    });
  });

  describe('one Diagnosis section (US3, FR-005–FR-007)', () => {
    // 064 (MVP v1.63.10): the diagnoses now share the consultation row, so the notes follow them.
    it('opens an open visit on Diagnosis: complaint, intake, signs and symptoms, the diagnoses, then the notes', async () => {
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      expect(stepButton('diagnosis')).toHaveAttribute('aria-pressed', 'true');
      expect(stepButton('diagnosis')).toHaveTextContent('Diagnosis');
      const headings = step('diagnosis').getAllByRole('heading').map((h) => h.textContent);
      const order = ['Chief complaint', 'Signs and symptoms', 'Diagnosis', 'Vital signs', 'Chronic conditions', 'Allergies', 'Notes'].map((title) => headings.indexOf(title));
      expect(order.every((at) => at >= 0)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      const signs = await openFindingsManager('Signs and symptoms');
      expect(signs.getByRole('combobox', { name: 'Search signs and symptoms' })).toBeInTheDocument();
      await userEvent.click(signs.getByRole('button', { name: 'Done' }));
      const diagnoses = await openFindingsManager('Diagnosis');
      expect(diagnoses.getByRole('combobox', { name: 'Search diagnoses' })).toBeInTheDocument();
      expect(step('diagnosis').getByRole('button', { name: 'Save notes' })).toBeInTheDocument();
      expect(document.getElementById('step-complaint')).toBeNull();
      expect(document.getElementById('step-findings')).toBeNull();
    });

    // Clinic feedback 2026-10-30 (two by two) superseded by 064: three columns, the notes in their own row - the notes keep their two lines.
    it('sets signs and symptoms beside the diagnoses, with two-line notes below', async () => {
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      const grid = document.querySelector('#step-diagnosis [data-layout="diagnosis-grid"]') as HTMLElement;
      expect(grid).toHaveClass('lg:grid-cols-3');
      expect([...grid.children].map((cell) => cell.querySelector('h2')?.textContent)).toEqual(['Chief complaint', 'Signs and symptoms', 'Diagnosis']);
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
      const manager = await openFindingsManager('Signs and symptoms');
      expect(manager.getByRole('combobox', { name: 'Search signs and symptoms' })).toBeInTheDocument();
      expect(manager.queryByRole('combobox', { name: 'Search diagnoses' })).toBeNull();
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

    describe('064: services need the consultation record (MVP §9 rule 31)', () => {
      it('with the setting on and nothing recorded: names what is missing, links to Diagnosis, and disables Add procedure', async () => {
        const user = userEvent.setup();
        vi.mocked(encountersApi.get).mockResolvedValue(detail({ services_need_record: true, missing_for_services: ['complaint', 'signs_symptoms', 'diagnosis'], chief_complaint: null }));
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        const reminder = within(step('procedures').getByTestId('services-record-reminder'));
        expect(reminder.getByText(/Before adding a service, record: the chief complaint, a sign or symptom \(or “No signs or symptoms”\), a diagnosis\./)).toBeInTheDocument();
        expect(step('procedures').getByRole('button', { name: 'Add procedure' })).toBeDisabled();
        await user.click(reminder.getByRole('button', { name: 'Open Diagnosis' }));
        expect(document.getElementById('step-diagnosis')).toHaveAttribute('data-panel-open', 'true');
      });

      it('names only what is still missing, and lets go once complaint, a sign and a diagnosis are recorded', async () => {
        vi.mocked(encountersApi.get).mockResolvedValue(detail({ services_need_record: true, diagnoses: [finding({ id: 's1', kind: 'sign', name: 'Cavity', tooth_numbers: [] })] }));
        const { unmount } = renderVisit();
        await screen.findByText('Visit ENC-00001');
        const reminder = within(step('procedures').getByTestId('services-record-reminder'));
        expect(reminder.getByText(/Before adding a service, record: a diagnosis\./)).toBeInTheDocument();
        expect(step('procedures').getByRole('button', { name: 'Add procedure' })).toBeDisabled();
        unmount();

        vi.mocked(encountersApi.get).mockResolvedValue(detail({ services_need_record: true, diagnoses: [finding({ id: 's1', kind: 'sign', name: 'Cavity', tooth_numbers: [] }), finding()] }));
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        expect(step('procedures').queryByTestId('services-record-reminder')).toBeNull();
        expect(step('procedures').getByRole('button', { name: 'Add procedure' })).toBeEnabled();
      });

      it('off (the default): no reminder and Add procedure stays enabled on an empty visit', async () => {
        vi.mocked(encountersApi.get).mockResolvedValue(detail({ services_need_record: false, chief_complaint: null }));
        renderVisit();
        await screen.findByText('Visit ENC-00001');
        expect(step('procedures').queryByTestId('services-record-reminder')).toBeNull();
        expect(step('procedures').getByRole('button', { name: 'Add procedure' })).toBeEnabled();
      });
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
      await user.type(dialog.getByRole('spinbutton', { name: 'Unit price' }), '100');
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
      await user.type(dialog.getByRole('spinbutton', { name: 'Unit price' }), '100');
      await user.click(dialog.getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalledWith('e1', expect.objectContaining({ diagnosis_id: 'd7' }), expect.any(String)));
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
      await user.type(dialog.getByRole('spinbutton', { name: 'Unit price' }), '100');
      await user.click(dialog.getByRole('button', { name: 'Save Changes' }));
      expect(await dialog.findByText(/Choose the diagnosis this service treats/)).toBeInTheDocument();
      expect(encountersApi.addProcedure).not.toHaveBeenCalled();

      const add = dialog.getByRole('combobox', { name: 'Add diagnosis' });
      await user.click(add);
      await user.type(add, 'Abscess');
      await user.click(await screen.findByRole('option', { name: 'Add "Abscess" as free text' }));
      await waitFor(() => expect(encountersApi.addDiagnosis).toHaveBeenCalledWith('e1', { name: 'Abscess', kind: 'diagnosis', type: 'primary' }, expect.any(String)));
      expect(await dialog.findByLabelText(/^For diagnosis/)).toHaveValue('d9');
      await user.click(dialog.getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalledWith('e1', expect.objectContaining({ diagnosis_id: 'd9' }), expect.any(String)));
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
