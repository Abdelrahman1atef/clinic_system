import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Encounter from '../../pages/Encounter';
import * as encountersApi from '../../api/encounters';
import * as servicesApi from '../../api/services';
import * as dentalApi from '../../api/dental';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as providersApi from '../../api/providers';
import * as documentsApi from '../../api/documents';
import * as catalogApi from '../../api/clinical-catalog';
import * as perioApi from '../../api/perio';
import { intakeApi } from '../../api/intake';
import { prescriptionsApi } from '../../api/prescriptions';
import { drugCatalogApi } from '../../api/drug-catalog';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import { doctorUser } from '../mocks/api';
import { switchLanguage } from '../setup';
import { amoxicillin, issued, prescription, visitData } from '../components/prescriptions/fixtures';

vi.mock('../../api/dental');
// 064: the visit's cards read the patient (photo) and the coverage with Patients Read - answered here so no test reaches the network.
vi.mock('../../api/patients', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/patients')>()), get: vi.fn(async () => ({ id: 'p1', photo_url: null }) as never), appointments: vi.fn(async () => ({ items: [], total: 0, skip: 0, take: 20 })) }));
vi.mock('../../api/coverage', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/coverage')>()), get: vi.fn(async () => null) }));
vi.mock('../../api/perio', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/perio')>()), create: vi.fn(), list: vi.fn() }));
vi.mock('../../api/clinical-catalog');
vi.mock('../../api/documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/documents')>()), list: vi.fn(), get: vi.fn(), fetchFile: vi.fn(), toothCounts: vi.fn(),
}));
vi.mock('../../api/treatment-plans', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/treatment-plans')>()), listForPatient: vi.fn() }));
vi.mock('../../api/providers', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/providers')>()), list: vi.fn() }));
vi.mock('../../api/encounters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/encounters')>()), get: vi.fn(), list: vi.fn(async () => ({ items: [], total: 0, skip: 0, take: 20 })), update: vi.fn(), findingSuggestions: vi.fn(async () => []),
}));
vi.mock('../../api/services', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/services')>()), list: vi.fn() }));
vi.mock('../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/intake')>();
  const fns = { getForAppointment: vi.fn(), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
});
vi.mock('../../api/prescriptions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/prescriptions')>()),
  prescriptionsApi: { forVisit: vi.fn(), forPatient: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), discard: vi.fn(), issue: vi.fn(), cancel: vi.fn(), correct: vi.fn() },
}));
vi.mock('../../api/drug-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/drug-catalog')>()),
  drugCatalogApi: { search: vi.fn(), mostUsed: vi.fn(), list: vi.fn(), create: vi.fn(), update: vi.fn(), activate: vi.fn(), deactivate: vi.fn() },
}));
vi.mock('../../components/prescriptions/print', () => ({ printPrescription: vi.fn(async () => undefined), prescriptionPdf: vi.fn(), prescriptionFileName: () => 'rx.pdf' }));
// Phase 1b (RX18): the panel reads the reader's sets for the chips — none here.
vi.mock('../../api/prescription-sets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/prescription-sets')>()),
  prescriptionSetsApi: { forVisit: vi.fn(async () => []), manage: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() },
}));

const PRESCRIBER = ['prescriptions:read', 'prescriptions:write', 'prescriptions:print'];
const prescriber = {
  ...doctorUser,
  permissions: [...doctorUser.permissions, ...PRESCRIBER],
  scopes: { ...doctorUser.scopes, 'prescriptions:read': 'all', 'prescriptions:write': 'own', 'prescriptions:print': 'all' } as Record<string, string>,
};

const diagnosis: encountersApi.Diagnosis = {
  id: 'd1', encounter_id: 'e1', patient_id: 'p1', kind: 'diagnosis', name: 'Periapical abscess', name_ar: null, code: 'K04.7', type: 'primary', certainty: 'confirmed',
  catalog_item_id: null, catalog_item: null, tooth_numbers: [], severity: null, description: null, notes: null, created_at: '',
};

const detail = (over: Partial<encountersApi.EncounterDetail> = {}): encountersApi.EncounterDetail => ({
  id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-10-28', start_time: '2026-10-28T09:00:00.000Z', end_time: null,
  status: 'in_progress', chief_complaint: 'Swelling', clinical_notes: null, examination_notes: null,
  follow_up_needed: false, follow_up_date: null, follow_up_notes: null, cancel_reason: null,
  patient: {
    id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', date_of_birth: null, gender: 'female', phone: '+966500000001',
    alerts: { allergies: null, chronic_conditions: null, current_medications: null, no_show_flag: false },
  },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', is_provider: true },
  appointment: null,
  diagnoses: [diagnosis],
  procedures: [],
  ...over,
});

const stepIds = () => Array.from(document.querySelectorAll('[data-testid="step-bar"] [data-step]')).map((b) => b.getAttribute('data-step'));
const stepButton = (id: string) => document.querySelector(`[data-testid="step-bar"] [data-step="${id}"]`) as HTMLElement;
const renderEncounter = (user: typeof doctorUser = prescriber) =>
  renderPage(<ToastProvider><Encounter /></ToastProvider>, { route: '/encounters/e1', path: '/encounters/:id', user });

/** 053 (MVP v1.51 §9 rule 16, §28, SC-001): the visit's *Prescription* section. */
describe('<Encounter> — prescriptions', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(encountersApi.get).mockReset().mockResolvedValue(detail());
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
    vi.mocked(prescriptionsApi.forVisit).mockReset().mockResolvedValue(visitData());
    vi.mocked(drugCatalogApi.mostUsed).mockReset().mockResolvedValue([amoxicillin]);
    vi.mocked(drugCatalogApi.search).mockReset().mockResolvedValue([amoxicillin]);
  });

  it('puts Prescription right after Diagnosis, with its count and its mark once one is issued', async () => {
    vi.mocked(prescriptionsApi.forVisit).mockResolvedValue(visitData({ prescriptions: [issued(), prescription({ id: 'rx9' }), issued({ id: 'rx8', status: 'cancelled' })] }));
    renderEncounter();
    await waitFor(() => expect(stepButton('prescription')).toBeTruthy());
    const ids = stepIds();
    expect(ids.indexOf('prescription')).toBe(ids.indexOf('diagnosis') + 1);
    await waitFor(() => expect(stepButton('prescription')).toHaveAttribute('data-done', 'true'));
    // Not cancelled: the issued one and the draft.
    expect(within(stepButton('prescription')).getByText('2')).toBeInTheDocument();
  });

  it('hides the section from a reader without Prescriptions Read', async () => {
    renderEncounter(doctorUser);
    await screen.findByText('ENC-00001', { exact: false });
    expect(stepButton('prescription')).toBeNull();
    expect(prescriptionsApi.forVisit).not.toHaveBeenCalled();
  });

  it('opens the section from Prescribe on a diagnosis, the diagnosis linked to the new prescription', async () => {
    const user = userEvent.setup();
    vi.mocked(prescriptionsApi.create).mockResolvedValue(prescription({ diagnoses: [{ diagnosis_id: 'd1', code: 'K04.7', name: 'Periapical abscess', name_ar: null, removed: false }] }));
    renderEncounter();
    await user.click(await screen.findByRole('button', { name: 'Prescribe' }));
    // The panel is a lazy chunk: under a full test shard it can take longer than the default second to load.
    const panel = await screen.findByTestId('prescription-panel', {}, { timeout: 5000 });
    // The new prescription opens with that diagnosis linked (its chip pressed) — wait for it before typing.
    await waitFor(() => expect(within(panel).getAllByTestId('rx-diagnosis-chip').some((c) => c.getAttribute('aria-pressed') === 'true')).toBe(true));
    await user.type(within(panel).getByLabelText('Add a drug'), 'Amox');
    await user.click(await screen.findByRole('option', { name: /Amoxicillin 500 mg/ }));
    await waitFor(() => expect(prescriptionsApi.create).toHaveBeenCalledWith('e1', expect.objectContaining({ diagnosis_ids: ['d1'] })));
  });

  it('lists the prescriptions in the summary as a row, never a warning', async () => {
    vi.mocked(prescriptionsApi.forVisit).mockResolvedValue(visitData({ prescriptions: [issued()] }));
    renderEncounter();
    await waitFor(() => expect(stepButton('summary')).toBeTruthy());
    await userEvent.click(stepButton('summary'));
    const row = await screen.findByTestId('summary-prescriptions');
    expect(row).toHaveTextContent('RX-2026-00001');
    expect(row).toHaveTextContent('1 drug');
  });
});
