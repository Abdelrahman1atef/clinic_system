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
import * as textSuggestionsApi from '../../api/text-suggestions';
import { intakeApi } from '../../api/intake';
import { ToastProvider } from '../../components/ui/Toast';
import { FollowUpCard } from '../../components/encounters/FollowUpCard';
import { renderPage } from '../render';
import { doctorUser } from '../mocks/api';
import { switchLanguage } from '../setup';

vi.mock('../../api/dental');
// 064: the visit's cards read the patient (photo) and the coverage with Patients Read - answered here so no test reaches the network.
vi.mock('../../api/patients', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/patients')>()), get: vi.fn(async () => ({ id: 'p1', photo_url: null }) as never) }));
vi.mock('../../api/coverage', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/coverage')>()), get: vi.fn(async () => null) }));
vi.mock('../../api/clinical-catalog');
vi.mock('../../api/perio', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/perio')>()), list: vi.fn() }));
vi.mock('../../api/documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/documents')>()), list: vi.fn(), toothCounts: vi.fn(),
}));
vi.mock('../../api/treatment-plans', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/treatment-plans')>()), listForPatient: vi.fn(),
}));
vi.mock('../../api/providers', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/providers')>()), list: vi.fn() }));
vi.mock('../../api/encounters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/encounters')>()), get: vi.fn(), update: vi.fn(), findingSuggestions: vi.fn(async () => []),
}));
vi.mock('../../api/services', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/services')>()), list: vi.fn() }));
vi.mock('../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/intake')>();
  const fns = { getForAppointment: vi.fn(), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
});
vi.mock('../../api/text-suggestions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/text-suggestions')>()), list: vi.fn(),
}));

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

const reader = { ...doctorUser, permissions: [...doctorUser.permissions, 'text_suggestions:read'] };
const COMPLAINT: textSuggestionsApi.TextSuggestion = {
  id: 's1', context: 'chief_complaint', language: 'en', title: 'Pain on chewing', body: 'Pain on chewing on the lower left for one week.',
  sort_order: 10, is_active: true, scope: 'clinic',
};
const EXAM: textSuggestionsApi.TextSuggestion = {
  ...COMPLAINT, id: 's2', context: 'examination_notes', title: 'Deep caries', body: 'Deep caries on the distal surface, close to the pulp.',
};

const renderEncounter = (user = reader) => renderPage(<ToastProvider><Encounter /></ToastProvider>, { route: '/encounters/e1', path: '/encounters/:id', user });
const diagnosisStep = () => within(document.getElementById('step-diagnosis') as HTMLElement);

/** 040 (MVP v1.36 §3 S1–S2, SC-001): the visit's long fields carry the Suggestions button. */
describe('<Encounter> text suggestions', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(encountersApi.get).mockReset().mockResolvedValue(detail());
    vi.mocked(encountersApi.update).mockReset().mockImplementation(async (_id, body) => detail(body as Partial<encountersApi.EncounterDetail>));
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
    vi.mocked(textSuggestionsApi.list).mockReset().mockImplementation(async (context) => (context === 'chief_complaint' ? [COMPLAINT] : [EXAM]));
  });

  it('adds a chief complaint in three clicks and saves it with the notes', async () => {
    renderEncounter();
    await screen.findByText('Visit ENC-00001');
    const step = diagnosisStep();
    expect(step.getByRole('button', { name: 'Suggestions for Clinical notes' })).toBeInTheDocument();
    await userEvent.click(step.getByRole('button', { name: 'Suggestions for Chief complaint' }));
    const dialog = await screen.findByRole('dialog', { name: 'Suggestions — Chief complaint' });
    expect(textSuggestionsApi.list).toHaveBeenCalledWith('chief_complaint');
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Insert: Pain on chewing' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(step.getByRole('textbox', { name: 'Chief complaint' })).toHaveValue('Toothache\nPain on chewing on the lower left for one week.');
    await userEvent.click(step.getByRole('button', { name: 'Save notes' }));
    await waitFor(() =>
      expect(encountersApi.update).toHaveBeenCalledWith('e1', expect.objectContaining({ chief_complaint: 'Toothache\nPain on chewing on the lower left for one week.' })),
    );
  });

  it('offers the examination field its own kind of suggestions', async () => {
    renderEncounter();
    await screen.findByText('Visit ENC-00001');
    await userEvent.click(diagnosisStep().getByRole('button', { name: 'Suggestions for Examination notes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Suggestions — Examination notes' });
    expect(textSuggestionsApi.list).toHaveBeenCalledWith('examination_notes');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Insert: Deep caries' }));
    expect(diagnosisStep().getByRole('textbox', { name: 'Examination notes' })).toHaveValue('Deep caries on the distal surface, close to the pulp.');
  });

  it('shows no button on a completed (read-only) visit', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'completed', end_time: '2026-10-04T09:30:00.000Z' }));
    renderEncounter();
    await screen.findByText(/read-only/i);
    expect(screen.queryByRole('button', { name: /^Suggestions for/ })).toBeNull();
  });

  it('puts the button on the follow-up notes', async () => {
    renderPage(
      <FollowUpCard
        value={{ follow_up_needed: true, follow_up_date: '', follow_up_notes: '' }}
        onChange={() => undefined}
        disabled={false}
        onSave={() => undefined}
        onBook={() => undefined}
        saving={false}
      />,
      { user: reader },
    );
    await userEvent.click(screen.getByRole('button', { name: 'Suggestions for Follow-up notes' }));
    expect(await screen.findByRole('dialog', { name: 'Suggestions — Follow-up notes' })).toBeInTheDocument();
    expect(textSuggestionsApi.list).toHaveBeenCalledWith('follow_up_notes');
  });
});
