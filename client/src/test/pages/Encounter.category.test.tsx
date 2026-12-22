import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Encounter from '../../pages/Encounter';
import * as encountersApi from '../../api/encounters';
import * as appointmentsApi from '../../api/appointments';
import * as patientsApi from '../../api/patients';
import * as coverageApi from '../../api/coverage';
import * as perioApi from '../../api/perio';
import * as documentsApi from '../../api/documents';
import * as dentalApi from '../../api/dental';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as catalogApi from '../../api/clinical-catalog';
import * as servicesApi from '../../api/services';
import * as providersApi from '../../api/providers';
import { intakeApi } from '../../api/intake';
import { renderPage } from '../render';
import { adminUser, assistantUser, doctorUser, makeApiError, ownerNonProvider } from '../mocks/api';
import { switchLanguage } from '../setup';

vi.mock('../../api/dental');
vi.mock('../../api/clinical-catalog');
vi.mock('../../api/perio', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/perio')>();
  return { ...actual, create: vi.fn(), list: vi.fn() };
});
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
vi.mock('../../api/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/services')>();
  return { ...actual, list: vi.fn() };
});
vi.mock('../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/encounters')>();
  return { ...actual, get: vi.fn(), list: vi.fn(), findingSuggestions: vi.fn(), update: vi.fn(), setCase: vi.fn() };
});
vi.mock('../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/appointments')>();
  return { ...actual, get: vi.fn() };
});
vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  return { ...actual, appointments: vi.fn(), get: vi.fn() };
});
vi.mock('../../api/coverage', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/coverage')>()), get: vi.fn() }));
vi.mock('../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/intake')>();
  const fns = { getForAppointment: vi.fn(), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
});

const detail = (over: Partial<encountersApi.EncounterDetail> = {}): encountersApi.EncounterDetail => ({
  id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-10-04', start_time: '2026-10-04T09:00:00.000Z', end_time: null,
  status: 'in_progress', chief_complaint: 'Toothache', clinical_notes: null, examination_notes: null,
  follow_up_needed: false, follow_up_date: null, follow_up_notes: null, cancel_reason: null,
  visit_category: 'follow_up', case_closed: false, case_closed_at: null, case_closed_by: null,
  patient: {
    id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', date_of_birth: '1990-02-01', gender: 'female', phone: '+966500000001',
    alerts: { allergies: null, chronic_conditions: null, current_medications: null, no_show_flag: false },
  },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', is_provider: true },
  appointment: null,
  diagnoses: [],
  procedures: [],
  ...over,
});

const renderVisit = (user: typeof doctorUser = doctorUser) => renderPage(<Encounter />, { route: '/encounters/e1', path: '/encounters/:id', user });

const visitCard = () => within(screen.getByRole('region', { name: 'This visit' }));
const finished = () => screen.queryByRole('checkbox', { name: 'Treatment finished' });

/**
 * 021 US20 (FR-124, FR-125; MVP v1.16 §9 rules 23–24; ui §11 *Visit page*): the visit's category — fixed when it
 * started — shows next to the patient's name, and the provider marks *Treatment finished* in the actions card.
 */
describe('<Encounter> — visit category and Treatment finished', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    sessionStorage.clear();
    vi.mocked(encountersApi.get).mockReset().mockResolvedValue(detail());
    vi.mocked(encountersApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(encountersApi.findingSuggestions).mockReset().mockResolvedValue([]);
    vi.mocked(encountersApi.setCase).mockReset();
    vi.mocked(appointmentsApi.get).mockReset();
    vi.mocked(patientsApi.appointments).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
    vi.mocked(patientsApi.get).mockReset().mockResolvedValue({ id: 'p1', photo_url: null } as never);
    vi.mocked(coverageApi.get).mockReset().mockResolvedValue(null);
    vi.mocked(perioApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(documentsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(documentsApi.toothCounts).mockReset().mockResolvedValue({});
    vi.mocked(dentalApi.getChart).mockReset().mockResolvedValue(null);
    vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [] } as never);
    vi.mocked(catalogApi.mostUsed).mockReset().mockResolvedValue([]);
    vi.mocked(catalogApi.search).mockReset().mockResolvedValue([]);
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [] });
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(intakeApi.getForEncounter).mockReset().mockResolvedValue(null);
  });

  // 064 (MVP v1.63.10 §9 rule 16): the category is in the visit card, labelled apart from the financial file type - no longer in the strip.
  it('shows the category fixed on the visit in the visit card', async () => {
    renderVisit();
    await screen.findByText('Visit ENC-00001');
    expect(visitCard().getByText('Follow-up')).toBeInTheDocument();
    expect(screen.queryByTestId('patient-strip')).toBeNull();
  });

  it('shows New visit to the provider in English and Arabic', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ visit_category: 'new_consultation' }));
    renderVisit();
    await screen.findByText('Visit ENC-00001');
    const card = visitCard();
    expect(card.getByText('New visit')).toBeInTheDocument();
    await switchLanguage('ar');
    expect(await card.findByText('زيارة جديدة')).toBeInTheDocument();
    await switchLanguage('en');
  });

  it('shows a treatment session as a Follow-up in the provider visit summary', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ visit_category: 'treatment_session' }));
    renderVisit();
    await screen.findByText('Visit ENC-00001');
    expect(visitCard().getByText('Follow-up')).toBeInTheDocument();
  });

  it('marks and clears Treatment finished on an in-progress visit', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ updated_at: '2026-10-04T09:00:00.000Z' }));
    vi.mocked(encountersApi.setCase).mockResolvedValueOnce(detail({ case_closed: true, case_closed_at: '2026-10-04T09:30:00.000Z', case_closed_by: 'u2', updated_at: '2026-10-04T09:30:00.000Z' }));
    renderVisit();
    await screen.findByText('Visit ENC-00001');
    expect(finished()).not.toBeChecked();
    expect(screen.getByText(/next visit with this doctor will be a new consultation/)).toBeInTheDocument();

    await user.click(finished()!);
    // Audit CLN-04 / T127: the decision names the visit version it was made from.
    await waitFor(() => expect(encountersApi.setCase).toHaveBeenCalledWith('e1', true, '2026-10-04T09:00:00.000Z'));
    expect(await screen.findByText('Treatment marked as finished')).toBeInTheDocument();
    expect(finished()).toBeChecked();

    vi.mocked(encountersApi.setCase).mockResolvedValueOnce(detail({ case_closed: false, updated_at: '2026-10-04T09:40:00.000Z' }));
    await user.click(finished()!);
    // The close moved the visit on, so the reopen is decided on the version the close wrote - never the one before it.
    await waitFor(() => expect(encountersApi.setCase).toHaveBeenLastCalledWith('e1', false, '2026-10-04T09:30:00.000Z'));
    expect(await screen.findByText('Treatment marked as ongoing')).toBeInTheDocument();
    expect(finished()).not.toBeChecked();
  });

  it('is offered on a completed visit as well, and shows the saved state', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'completed', end_time: '2026-10-04T09:40:00.000Z', case_closed: true }));
    renderVisit();
    await screen.findByText('Visit ENC-00001');
    expect(finished()).toBeChecked();
  });

  it('keeps the toggle as it was when the server refuses', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.setCase).mockRejectedValue(makeApiError(409, 'This visit was cancelled and can no longer be changed'));
    renderVisit();
    await screen.findByText('Visit ENC-00001');
    await user.click(finished()!);
    expect(await screen.findByText('This visit was cancelled and can no longer be changed')).toBeInTheDocument();
    expect(finished()).not.toBeChecked();
  });

  it('is not offered on a cancelled visit, to non-providers or without Encounters Update', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'cancelled', cancel_reason: 'Left' }));
    const { unmount } = renderVisit();
    await screen.findByText('Visit ENC-00001');
    expect(finished()).toBeNull();
    unmount();

    vi.mocked(encountersApi.get).mockResolvedValue(detail());
    const owner = renderVisit(ownerNonProvider as typeof doctorUser);
    await screen.findByText('Visit ENC-00001');
    expect(finished()).toBeNull();
    owner.unmount();

    renderVisit({ ...assistantUser, permissions: [...assistantUser.permissions] } as typeof doctorUser);
    await screen.findByText('Visit ENC-00001');
    expect(finished()).toBeNull();
  });

  it('is offered to a full-scope provider (the owner) as well', async () => {
    renderVisit(adminUser as typeof doctorUser);
    await screen.findByText('Visit ENC-00001');
    expect(finished()).not.toBeNull();
  });
});
