import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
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
import { addDays, localToday } from '../../utils/date';
import { assistantUser, doctorUser } from '../mocks/api';
import { switchLanguage } from '../setup';
import { intake as intakeFixture } from '../components/intake/fixtures';
import { examRow } from '../components/perio/fixtures';
import * as reportEventsApi from '../../api/report-events';
import { printPdf } from '../../components/billing/reportHeaders';

vi.mock('../../api/dental');
vi.mock('../../api/clinical-catalog');
vi.mock('../../api/report-events');
// 062 (FR-005): the visit report prints a built PDF through printPdf - never the application page.
vi.mock('../../components/billing/reportHeaders', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../components/billing/reportHeaders')>()),
  printPdf: vi.fn(async () => undefined),
}));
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
  // 021 US8: the chart's suggestions are read on an open visit with the chart grant.
  return { ...actual, get: vi.fn(), list: vi.fn(), update: vi.fn(), updateFollowUp: vi.fn(), complete: vi.fn(), cancel: vi.fn(), reopen: vi.fn(), findingSuggestions: vi.fn(async () => []) };
});
vi.mock('../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/appointments')>();
  return { ...actual, get: vi.fn() };
});
vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  // 064: the visit's cards read the patient (photo) and the coverage with Patients Read.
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
  patient: {
    id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', date_of_birth: '1990-02-01', gender: 'female', phone: '+966500000001',
    alerts: { allergies: 'Penicillin', chronic_conditions: null, current_medications: 'Metformin', no_show_flag: true },
  },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', is_provider: true },
  appointment: { id: 'a1', appointment_number: 'APT-00009', status: 'in_progress', date: '2026-10-04', start_time: '09:00' },
  diagnoses: [],
  procedures: [],
  ...over,
});

const completed = (over: Partial<encountersApi.EncounterDetail> = {}) =>
  detail({ status: 'completed', end_time: '2026-10-04T09:40:00.000Z', ...over });

const appointment = (over: Partial<appointmentsApi.Appointment> = {}): appointmentsApi.Appointment => ({
  id: 'a1', branch_id: 'br1', patient_id: 'p1', provider_id: 'u2', room_id: null, service_id: null, appointment_number: 'APT-00009', date: '2026-10-04T00:00:00.000Z',
  start_time: '09:00', end_time: '09:30', duration: 30, type: 'new', status: 'in_progress', priority: 'normal', chief_complaint: null, notes: null, check_in_time: null,
  check_out_time: null, cancellation_reason: null, source: 'phone', rescheduled_from: null, rebooked_from: null, created_at: '', updated_at: '',
  patient: { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', first_name_ar: null, last_name_ar: null, phone: '+966500000001', no_show_count: 3, no_show_flag: true },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, specialty: null },
  room: null, service: null,
  ...over,
});

/** The doctor with the chart, the plans and periodontal charting (the Chart step and its perio card). */
const full = { ...doctorUser, permissions: [...doctorUser.permissions, 'dental_chart:read', 'dental_chart:write', 'treatment_plans:read', 'treatment_plans:write'] };

const Where = () => {
  const location = useLocation();
  return (
    <div>
      <p>target {location.pathname}{location.search}</p>
      <pre data-testid="state">{JSON.stringify(location.state ?? null)}</pre>
    </div>
  );
};

const renderVisit = (user: typeof doctorUser = full, route = '/encounters/e1') =>
  renderPage(<main id="app-main"><Encounter /></main>, {
    route,
    path: '/encounters/:id',
    user,
    extraRoutes: (
      <>
        <Route path="/encounters" element={<Where />} />
        <Route path="/patients/:id" element={<Where />} />
        <Route path="/patients/:patientId/perio/:examId" element={<Where />} />
        <Route path="/appointments" element={<Where />} />
        <Route path="/today" element={<Where />} />
      </>
    ),
  });

const step = (id: string) => within(document.getElementById(`step-${id}`) as HTMLElement);
const strip = () => within(screen.getByTestId('patient-strip'));
const summaryRow = (label: string) => step('summary').getByRole('button', { name: `Go to step: ${label}` }).parentElement as HTMLElement;
const nextSteps = () => screen.queryByRole('region', { name: 'Next steps' });

describe('<Encounter> — 021 US4: the patient in view, follow-up after completion, next steps', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    sessionStorage.clear();
    vi.mocked(encountersApi.get).mockReset().mockResolvedValue(detail());
    vi.mocked(encountersApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(encountersApi.update).mockReset();
    vi.mocked(encountersApi.updateFollowUp).mockReset();
    vi.mocked(encountersApi.complete).mockReset();
    vi.mocked(appointmentsApi.get).mockReset().mockResolvedValue(appointment());
    vi.mocked(patientsApi.appointments).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
    vi.mocked(patientsApi.get).mockReset().mockResolvedValue({ id: 'p1', photo_url: null } as never);
    vi.mocked(coverageApi.get).mockReset().mockResolvedValue(null);
    vi.mocked(perioApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(perioApi.create).mockReset();
    vi.mocked(documentsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(documentsApi.toothCounts).mockReset().mockResolvedValue({});
    vi.mocked(dentalApi.getChart).mockReset().mockResolvedValue(null);
    vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [] } as never);
    vi.mocked(catalogApi.mostUsed).mockReset().mockResolvedValue([]);
    vi.mocked(catalogApi.search).mockReset().mockResolvedValue([]);
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [] });
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(intakeApi.getForEncounter).mockReset().mockResolvedValue(null);
    vi.mocked(intakeApi.getForAppointment).mockReset().mockResolvedValue(null);
  });
  afterEach(() => sessionStorage.clear());

  it('sends one versioned autosave for edits across the complaint and notes fields', async () => {
    const initialVersion = '2026-10-04T09:00:00.000Z';
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ updated_at: initialVersion }));
    vi.mocked(encountersApi.update).mockResolvedValue(detail({
      chief_complaint: 'Gum pain', clinical_notes: 'Swelling', examination_notes: 'Tenderness',
      updated_at: '2026-10-04T09:01:00.000Z',
    }));
    renderVisit();
    await screen.findByRole('textbox', { name: 'Chief complaint' });
    vi.useFakeTimers();
    try {
      fireEvent.change(screen.getByRole('textbox', { name: 'Chief complaint' }), { target: { value: 'Gum pain' } });
      await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
      fireEvent.change(screen.getByRole('textbox', { name: 'Visit details' }), { target: { value: 'Swelling' } });
      fireEvent.change(document.getElementsByName('examination_notes')[0], { target: { value: 'Tenderness' } });
      await act(async () => { await vi.advanceTimersByTimeAsync(1999); });
      expect(encountersApi.update).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(encountersApi.update).toHaveBeenCalledExactlyOnceWith('e1', {
        chief_complaint: 'Gum pain', clinical_notes: 'Swelling', examination_notes: 'Tenderness', expected_updated_at: initialVersion,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits for the in-flight save before sending newer notes and leaves failed text for manual retry', async () => {
    const firstVersion = '2026-10-04T09:00:00.000Z';
    const secondVersion = '2026-10-04T09:01:00.000Z';
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ updated_at: firstVersion }));
    let finishFirst: (saved: encountersApi.EncounterDetail) => void = () => undefined;
    vi.mocked(encountersApi.update)
      .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
      .mockRejectedValueOnce(new Error('Save failed'));
    renderVisit();
    const field = await screen.findByRole('textbox', { name: 'Chief complaint' });
    vi.useFakeTimers();
    try {
      fireEvent.change(field, { target: { value: 'First draft' } });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      fireEvent.change(field, { target: { value: 'Newer draft' } });
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(encountersApi.update).toHaveBeenCalledTimes(1);
      await act(async () => { finishFirst(detail({ chief_complaint: 'First draft', updated_at: secondVersion })); });
      await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
      expect(encountersApi.update).toHaveBeenCalledTimes(2);
      expect(encountersApi.update).toHaveBeenLastCalledWith('e1', expect.objectContaining({
        chief_complaint: 'Newer draft', expected_updated_at: secondVersion,
      }));
      expect(field).toHaveValue('Newer draft');
    } finally {
      vi.useRealTimers();
    }
  });

  // ---- FR-026: the patient strip -----------------------------------------------------------------------------
  describe('patient strip', () => {
    it('collapses after scrolling and lets the user reopen details without changing the scroll position', async () => {
      renderVisit();
      const main = screen.getByRole('main');
      await screen.findByText('Visit ENC-00001');

      // The strip collapses from a scroll listener attached in an effect, so the collapse is a state change
      // that lands after the event, not during it. Retry the scroll and wait for the state it produces:
      // asserting in the dispatch's own tick is what lost this race on a busy machine.
      await waitFor(() => {
        main.scrollTop = 250;
        fireEvent.scroll(main);
        expect(screen.getByTestId('visit-header')).toHaveAttribute('data-collapsed', 'true');
      });
      const toggle = screen.getByRole('button', { name: 'Show visit details' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(toggle).toHaveAccessibleDescription('Clinical alerts');
      expect(screen.getByTestId('visit-header')).toHaveAttribute('data-collapsed', 'true');
      expect(screen.queryByRole('heading', { name: 'Visit ENC-00001' })).not.toBeInTheDocument();

      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByTestId('visit-header')).toHaveAttribute('data-collapsed', 'false');
      expect(screen.getByRole('heading', { name: 'Visit ENC-00001' })).toBeInTheDocument();
      expect(main.scrollTop).toBe(250);

      main.scrollTop = 0;
      fireEvent.scroll(main);
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Show visit details' })).not.toBeInTheDocument());
      expect(screen.getByTestId('visit-header')).toHaveAttribute('data-collapsed', 'false');
    });

    // 064 (MVP v1.63.10 §9 rule 16): the strip keeps the clinical alerts; who the patient is, the intake and the appointment moved to their cards.
    it('sits in the sticky header, above the section buttons, with the clinical alerts only', async () => {
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      const el = screen.getByTestId('patient-strip');
      expect(el.closest('[data-testid="visit-header"]')).not.toBeNull();
      // Reception walk 2026-10-19: the section buttons sit under the cards, below the sticky header.
      const stepBar = document.querySelector('[data-testid="step-bar"]') as HTMLElement;
      expect(el.compareDocumentPosition(stepBar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      expect(strip().getByText('Allergies: Penicillin')).toBeInTheDocument();
      expect(strip().getByText('Current medications: Metformin')).toBeInTheDocument();
      expect(strip().getByText('Repeated no-shows')).toBeInTheDocument();
      expect(strip().queryByText(/Chronic conditions/)).toBeNull();
      // Identity once, in the patient card.
      expect(strip().queryByRole('link')).toBeNull();
      expect(strip().queryByText('P-00001')).toBeNull();
      const card = within(screen.getByRole('region', { name: 'Patient' }));
      expect(card.getByRole('link', { name: 'Sara Ali' })).toHaveAttribute('href', '/patients/p1?tab=visits');
      expect(card.getByText('P-00001')).toBeInTheDocument();
      expect(card.getByText(/^\d+ years$/)).toBeInTheDocument();
      expect(card.getByText('Female')).toBeInTheDocument();
    });

    it('shows the visit intake (020) once, in its card, loaded once with the page - not again in the strip', async () => {
      vi.mocked(intakeApi.getForEncounter).mockResolvedValue(intakeFixture());
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      expect(await step('diagnosis').findByText('120/80')).toBeInTheDocument();
      expect(strip().queryByText(/BP 120\/80/)).toBeNull();
      expect(strip().queryByText('No intake')).toBeNull();
      expect(intakeApi.getForEncounter).toHaveBeenCalledTimes(1);
    });

    it('has one intake editor: Record intake is in the Diagnosis intake card, not in the strip', async () => {
      const user = userEvent.setup();
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      expect(strip().queryByRole('button', { name: 'Record intake' })).toBeNull();
      await user.click(await step('diagnosis').findByRole('button', { name: 'Record intake' }));
      expect(await screen.findByRole('dialog', { name: 'Record intake' })).toBeInTheDocument();
    });

    it('links the appointment number in the visit card: it opens the appointment', async () => {
      const user = userEvent.setup();
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      expect(strip().queryByRole('button', { name: 'Open appointment APT-00009' })).toBeNull();
      await user.click(within(screen.getByRole('region', { name: 'This visit' })).getByRole('button', { name: 'Open appointment APT-00009' }));
      await waitFor(() => expect(appointmentsApi.get).toHaveBeenCalledWith('a1'));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
    });

    it('carries the read-only notice of a completed visit', async () => {
      vi.mocked(encountersApi.get).mockResolvedValue(completed());
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      expect(strip().getByText('This visit is Completed and read-only.')).toBeInTheDocument();
    });

    it('drops the old alert banner (the strip carries the alerts)', async () => {
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      expect(screen.getAllByText('Allergies: Penicillin')).toHaveLength(1);
    });
  });

  // ---- FR-027: the periodontal card of the Chart step ----------------------------------------------------------
  describe('periodontal card', () => {
    const rows = [
      examRow({ id: 'x1', exam_date: '2026-10-04', status: 'draft', encounter_id: 'e1', completed_at: null }),
      examRow({ id: 'x2', exam_date: '2026-04-01', status: 'completed', encounter_id: 'other', summary: { ...examRow().summary!, bop_pct: 18.5, sites_ge4: 7 } }),
      examRow({ id: 'x0', exam_date: '2025-10-01', status: 'completed', encounter_id: null }),
    ];

    it('lists the exams of this visit and the last completed exam with its summary, with New exam and Open', async () => {
      const user = userEvent.setup();
      vi.mocked(perioApi.list).mockResolvedValue(rows);
      renderVisit();
      const card = within(await waitFor(() => screen.getByTestId('encounter-perio-card')));
      expect(document.getElementById('step-perio')!.contains(screen.getByTestId('encounter-perio-card'))).toBe(true);
      await waitFor(() => expect(perioApi.list).toHaveBeenCalledWith('p1'));

      const linked = within(await card.findByTestId('perio-linked'));
      expect(linked.getAllByRole('button', { name: 'Open' })).toHaveLength(1);
      expect(linked.getByText('Draft')).toBeInTheDocument();
      const last = within(card.getByTestId('perio-last'));
      expect(last.getByText('Completed')).toBeInTheDocument();
      expect(last.getByText('18.5%')).toBeInTheDocument();
      expect(last.getByText('7')).toBeInTheDocument();
      expect(card.getByRole('button', { name: 'New perio exam' })).toBeInTheDocument();

      await user.click(last.getByRole('button', { name: 'Open' }));
      expect(await screen.findByText('target /patients/p1/perio/x2')).toBeInTheDocument();
    });

    it('says so when the visit has no exam and the patient has none completed', async () => {
      renderVisit();
      const card = within(await waitFor(() => screen.getByTestId('encounter-perio-card')));
      expect(await card.findByText('No periodontal exam in this visit.')).toBeInTheDocument();
      expect(card.getByText('No completed exam yet.')).toBeInTheDocument();
    });

    it('is not shown without perio_chart:read', async () => {
      renderVisit({ ...full, permissions: full.permissions.filter((p) => !p.startsWith('perio_chart')) });
      await screen.findByText('Visit ENC-00001');
      expect(screen.queryByTestId('encounter-perio-card')).toBeNull();
      expect(perioApi.list).not.toHaveBeenCalled();
    });
  });

  // ---- FR-028: the summary rows -------------------------------------------------------------------------------
  describe('summary rows', () => {
    it('lists Periodontal exams and Documents as None, with no new warning, and Complete visit stays', async () => {
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      await waitFor(() => expect(perioApi.list).toHaveBeenCalled());
      expect(summaryRow('Periodontal exams')).toHaveTextContent('None');
      expect(summaryRow('Documents')).toHaveTextContent('None');
      const warnings = screen.queryByTestId('summary-warnings')?.textContent ?? '';
      expect(warnings).not.toMatch(/perio|document/i);
      expect(step('summary').getByRole('button', { name: 'Close visit' })).toBeEnabled();
    });

    it('lists the exams linked to the visit', async () => {
      vi.mocked(perioApi.list).mockResolvedValue([examRow({ id: 'x1', exam_date: '2026-10-04', encounter_id: 'e1' }), examRow({ id: 'x2', exam_date: '2026-04-01', encounter_id: null })]);
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      await waitFor(() => expect(summaryRow('Periodontal exams')).not.toHaveTextContent('None'));
      expect(summaryRow('Periodontal exams')).toHaveTextContent('Completed');
      expect(within(summaryRow('Periodontal exams')).getAllByRole('listitem')).toHaveLength(1);
    });
  });

  // ---- FR-029: follow-up after completion ---------------------------------------------------------------------
  describe('follow-up after completion', () => {
    const date = addDays(localToday(), 14);

    it('keeps the follow-up editable on a completed visit and saves it through PUT /encounters/:id/follow-up', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.get).mockResolvedValue(completed({ follow_up_needed: true, follow_up_date: date, follow_up_notes: 'Check the filling' }));
      vi.mocked(encountersApi.updateFollowUp).mockResolvedValue(completed({ follow_up_needed: true, follow_up_date: date, follow_up_notes: 'Check the filling and the bite' }));
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      const card = within(step('summary').getByText('Follow-up').closest('section') as HTMLElement);
      expect(card.getByLabelText('Follow-up needed')).toBeEnabled();
      await user.type(card.getByLabelText(/^Follow-up notes/), ' and the bite');
      await user.click(card.getByRole('button', { name: 'Save Changes' }));
      await waitFor(() =>
        expect(encountersApi.updateFollowUp).toHaveBeenCalledWith('e1', { follow_up_needed: true, follow_up_date: date, follow_up_notes: 'Check the filling and the bite' })
      );
      expect(encountersApi.update).not.toHaveBeenCalled();
      expect(await screen.findByText('Follow-up saved')).toBeInTheDocument();
    });

    it('books the follow-up from a completed visit with patient, provider, date, type and the notes', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.get).mockResolvedValue(completed({ follow_up_needed: true, follow_up_date: date, follow_up_notes: 'Check the filling' }));
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      const card = within(step('summary').getByText('Follow-up').closest('section') as HTMLElement);
      await user.click(card.getByRole('button', { name: 'Book follow-up' }));
      expect(await screen.findByText('target /appointments')).toBeInTheDocument();
      const state = JSON.parse(screen.getByTestId('state').textContent ?? 'null');
      expect(state).toMatchObject({ bookPatient: { id: 'p1' }, date, providerId: 'u2', type: 'follow_up', notes: 'Check the filling' });
      // Nothing was pending, so nothing was saved on the way.
      expect(encountersApi.updateFollowUp).not.toHaveBeenCalled();
    });

    it('saves a changed follow-up through the new route before booking from a completed visit', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.get).mockResolvedValue(completed({ follow_up_needed: true, follow_up_date: date, follow_up_notes: null }));
      vi.mocked(encountersApi.updateFollowUp).mockResolvedValue(completed({ follow_up_needed: true, follow_up_date: date, follow_up_notes: 'Bring the X-ray' }));
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      const card = within(step('summary').getByText('Follow-up').closest('section') as HTMLElement);
      await user.type(card.getByLabelText(/^Follow-up notes/), 'Bring the X-ray');
      await user.click(card.getByRole('button', { name: 'Book follow-up' }));
      expect(await screen.findByText('target /appointments')).toBeInTheDocument();
      expect(encountersApi.updateFollowUp).toHaveBeenCalledWith('e1', expect.objectContaining({ follow_up_notes: 'Bring the X-ray' }));
      expect(JSON.parse(screen.getByTestId('state').textContent ?? 'null')).toMatchObject({ notes: 'Bring the X-ray' });
    });

    it('carries the notes when booking from an open visit too', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.get).mockResolvedValue(detail({ follow_up_needed: true, follow_up_date: date, follow_up_notes: 'Recheck in two weeks' }));
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      const card = within(step('summary').getByText('Follow-up').closest('section') as HTMLElement);
      await user.click(card.getByRole('button', { name: 'Book follow-up' }));
      expect(await screen.findByText('target /appointments')).toBeInTheDocument();
      expect(JSON.parse(screen.getByTestId('state').textContent ?? 'null')).toMatchObject({ notes: 'Recheck in two weeks', type: 'follow_up' });
    });

    it('offers Book follow-up to a user who may book but not update the visit, with the fields read-only', async () => {
      vi.mocked(encountersApi.get).mockResolvedValue(completed({ follow_up_needed: true, follow_up_date: date }));
      renderVisit({ ...assistantUser, permissions: [...assistantUser.permissions, 'appointments:create'] });
      await screen.findByText('Visit ENC-00001');
      const card = within(step('summary').getByText('Follow-up').closest('section') as HTMLElement);
      expect(card.getByLabelText('Follow-up needed')).toBeDisabled();
      expect(card.queryByRole('button', { name: 'Save Changes' })).toBeNull();
      expect(card.getByRole('button', { name: 'Book follow-up' })).toBeInTheDocument();
    });

    it('offers neither to a user who may do neither, and nothing on a cancelled visit', async () => {
      vi.mocked(encountersApi.get).mockResolvedValue(completed({ follow_up_needed: true, follow_up_date: date }));
      renderVisit(assistantUser);
      await screen.findByText('Visit ENC-00001');
      let card = within(step('summary').getByText('Follow-up').closest('section') as HTMLElement);
      expect(card.queryByRole('button', { name: 'Save Changes' })).toBeNull();
      expect(card.queryByRole('button', { name: 'Book follow-up' })).toBeNull();
      cleanup();

      vi.mocked(encountersApi.get).mockResolvedValue(detail({ status: 'cancelled', follow_up_needed: true, follow_up_date: date }));
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      card = within(step('summary').getByText('Follow-up').closest('section') as HTMLElement);
      expect(card.getByLabelText('Follow-up needed')).toBeDisabled();
      expect(card.queryByRole('button', { name: 'Save Changes' })).toBeNull();
      expect(card.queryByRole('button', { name: 'Book follow-up' })).toBeNull();
    });
  });

  // ---- FR-030: next steps ---------------------------------------------------------------------------------------
  describe('next steps', () => {
    const completeVisit = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(step('summary').getByRole('button', { name: 'Close visit' }));
      await user.click(screen.getByRole('button', { name: 'Confirm' }));
      await waitFor(() => expect(encountersApi.complete).toHaveBeenCalledWith('e1'));
    };

    it('shows Next steps at the top after Complete visit: Book follow-up, Back to Today, Print visit summary', async () => {
      const user = userEvent.setup();
      const followUp = { follow_up_needed: true, follow_up_date: addDays(localToday(), 7), follow_up_notes: 'Polish' };
      vi.mocked(encountersApi.get).mockResolvedValue(detail(followUp));
      vi.mocked(encountersApi.complete).mockResolvedValue(completed(followUp));
      vi.mocked(reportEventsApi.recordReportEvent).mockReset().mockResolvedValue(undefined);
      vi.mocked(printPdf).mockClear();
      const windowPrint = vi.spyOn(window, 'print').mockImplementation(() => undefined);
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      expect(nextSteps()).toBeNull();
      await completeVisit(user);

      const panel = within(await screen.findByRole('region', { name: 'Next steps' }));
      expect(sessionStorage.getItem('visit.justCompleted')).toBe('e1');
      expect(panel.getByRole('button', { name: 'Book follow-up' })).toBeInTheDocument();
      expect(panel.getByRole('button', { name: 'Back to Today' })).toBeInTheDocument();
      expect(panel.queryByRole('button', { name: /invoice/i })).toBeNull();
      // At the top: before the first step.
      const region = screen.getByRole('region', { name: 'Next steps' });
      expect(region.compareDocumentPosition(document.getElementById('step-diagnosis')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      // 021 US13 (T123): *Print* now lives in the report menu (Print / Save PDF / Save to documents).
      await user.click(panel.getByRole('button', { name: 'Print / Save' }));
      await user.click(await screen.findByRole('button', { name: 'Print' }));
      await waitFor(() => expect(printPdf).toHaveBeenCalledTimes(1));
      expect(reportEventsApi.recordReportEvent).toHaveBeenCalledWith(expect.objectContaining({ kind: 'visit', format: 'pdf' }));
      expect(windowPrint).not.toHaveBeenCalled();
      windowPrint.mockRestore();

      await user.click(panel.getByRole('button', { name: 'Book follow-up' }));
      expect(await screen.findByText('target /appointments')).toBeInTheDocument();
      expect(JSON.parse(screen.getByTestId('state').textContent ?? 'null')).toMatchObject({ notes: 'Polish', type: 'follow_up' });
      // Leaving the visit clears the mark.
      expect(sessionStorage.getItem('visit.justCompleted')).toBeNull();
    });

    it('offers no Book follow-up when none is needed or it is already booked', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.complete).mockResolvedValue(completed());
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      await completeVisit(user);
      const panel = within(await screen.findByRole('region', { name: 'Next steps' }));
      expect(panel.queryByRole('button', { name: 'Book follow-up' })).toBeNull();
      cleanup();

      sessionStorage.setItem('visit.justCompleted', 'e1');
      vi.mocked(encountersApi.get).mockResolvedValue(completed({ follow_up_needed: true, follow_up_date: addDays(localToday(), 7) }));
      vi.mocked(patientsApi.appointments).mockResolvedValue({ items: [{ id: 'a7', date: addDays(localToday(), 7), start_time: '10:00', end_time: '10:30', type: 'follow_up', status: 'scheduled' }], total: 1, skip: 0, take: 20 } as never);
      renderVisit();
      const again = within(await screen.findByRole('region', { name: 'Next steps' }));
      await waitFor(() => expect(patientsApi.appointments).toHaveBeenCalledWith('p1', { take: 20 }));
      expect(again.queryByRole('button', { name: 'Book follow-up' })).toBeNull();
    });

    it('survives a reload (sessionStorage) for this visit only', async () => {
      sessionStorage.setItem('visit.justCompleted', 'e1');
      vi.mocked(encountersApi.get).mockResolvedValue(completed());
      renderVisit();
      expect(await screen.findByRole('region', { name: 'Next steps' })).toBeInTheDocument();
      cleanup();

      sessionStorage.setItem('visit.justCompleted', 'e9');
      renderVisit();
      await screen.findByText('Visit ENC-00001');
      expect(nextSteps()).toBeNull();
    });

    it('is cleared when the user leaves the visit', async () => {
      const user = userEvent.setup();
      sessionStorage.setItem('visit.justCompleted', 'e1');
      vi.mocked(encountersApi.get).mockResolvedValue(completed());
      renderVisit();
      await screen.findByRole('region', { name: 'Next steps' });
      await user.click(screen.getByRole('button', { name: 'Back to visits' }));
      expect(await screen.findByText('target /encounters')).toBeInTheDocument();
      expect(sessionStorage.getItem('visit.justCompleted')).toBeNull();
    });

    it('Back to Today goes to the board', async () => {
      const user = userEvent.setup();
      sessionStorage.setItem('visit.justCompleted', 'e1');
      vi.mocked(encountersApi.get).mockResolvedValue(completed());
      renderVisit();
      const panel = within(await screen.findByRole('region', { name: 'Next steps' }));
      await user.click(panel.getByRole('button', { name: 'Back to Today' }));
      expect(await screen.findByText('target /today')).toBeInTheDocument();
    });
  });

  // ---- FR-032: Back follows `from` -------------------------------------------------------------------------------
  describe('back link', () => {
    it.each([
      ['/encounters/e1?from=visits', 'Back to patient', 'target /patients/p1?tab=visits'],
      ['/encounters/e1?from=timeline', 'Back to patient', 'target /patients/p1?tab=timeline'],
      ['/encounters/e1?from=overview', 'Back to patient', 'target /patients/p1'],
      ['/encounters/e1?from=today', 'Back to Today', 'target /today'],
      ['/encounters/e1', 'Back to visits', 'target /encounters'],
      ['/encounters/e1?from=nonsense', 'Back to visits', 'target /encounters'],
    ])('%s → %s', async (route, label, target) => {
      const user = userEvent.setup();
      renderVisit(full, route);
      await screen.findByText('Visit ENC-00001');
      fireEvent.click(screen.getByRole('button', { name: label }));
      expect(await screen.findByText(target)).toBeInTheDocument();
      void user;
    });
  });

  it('renders the strip and the next steps in Arabic', async () => {
    sessionStorage.setItem('visit.justCompleted', 'e1');
    vi.mocked(encountersApi.get).mockResolvedValue(completed());
    await switchLanguage('ar');
    renderVisit();
    expect(await screen.findByRole('region', { name: 'الخطوات التالية' })).toBeInTheDocument();
    expect(strip().getByText('الحساسية: Penicillin')).toBeInTheDocument();
  });
});
