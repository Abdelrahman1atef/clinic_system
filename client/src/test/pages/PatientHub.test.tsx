import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation, useNavigate } from 'react-router-dom';
import PatientHub from '../../pages/PatientHub';
import * as patientsApi from '../../api/patients';
import * as dentalApi from '../../api/dental';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as documentsApi from '../../api/documents';
import * as perioApi from '../../api/perio';
import * as appointmentsApi from '../../api/appointments';
import * as encountersApi from '../../api/encounters';
import * as providersApi from '../../api/providers';
import * as coverageApi from '../../api/coverage';
import * as insuranceCompaniesApi from '../../api/insurance-companies';
import * as careEpisodesApi from '../../api/care-episodes';
import { examRow } from '../components/perio/fixtures';
import { PATIENT, appointmentRow, receptionistSummary, summaryAppointment, summaryFor } from '../components/patients/hub/fixtures';
import { renderPage } from '../render';
import { adminUser, doctorUser, makeApiError, ownerNonProvider, receptionistUser } from '../mocks/api';
import { ageParts, localToday } from '../../utils/date';
import { hubTabFromHash } from '../../components/patients/hub/hubTabs';
import { switchLanguage } from '../setup';
import { microbiologyApi } from '../../api/microbiology';

vi.mock('../../api/patients');
vi.mock('../../api/dental');
// Legacy chart tests run with the feature policy disabled unless a test opts into strict mode.
vi.mock('../../api/care-episodes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/care-episodes')>()),
  policyStatus: vi.fn().mockResolvedValue({ strict: false }),
}));
// PlanFormDialog and the examiner dialog load the provider list on mount — keep it off the network.
vi.mock('../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/providers')>();
  return { ...actual, list: vi.fn().mockResolvedValue([]) };
});
vi.mock('../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/appointments')>();
  return { ...actual, list: vi.fn(), get: vi.fn(), nextAvailable: vi.fn(), book: vi.fn(), checkIn: vi.fn(), walkIn: vi.fn(), visitCategory: vi.fn() };
});
vi.mock('../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/encounters')>();
  return { ...actual, create: vi.fn(), list: vi.fn() };
});
vi.mock('../../api/treatment-plans', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/treatment-plans')>();
  return { ...actual, listForPatient: vi.fn() };
});
vi.mock('../../api/perio', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/perio')>();
  return { ...actual, list: vi.fn(), create: vi.fn() };
});
vi.mock('../../api/documents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/documents')>();
  return { ...actual, list: vi.fn(), get: vi.fn(), fetchFile: vi.fn(), archive: vi.fn(), toothCounts: vi.fn(async () => ({})) };
});
// The appointment dialog reads the appointment's intake.
vi.mock('../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/intake')>();
  const fns = { getForAppointment: vi.fn().mockResolvedValue(null), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
});

// 021 US19: the file-type chip opens the coverage dialog.
vi.mock('../../api/coverage');
vi.mock('../../api/insurance-companies');
vi.mock('../../api/microbiology', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/microbiology')>()), microbiologyApi: { ...(await importOriginal<typeof import('../../api/microbiology')>()).microbiologyApi, listForPatient: vi.fn(async () => []) } }));

const coverageRow = (over: Partial<coverageApi.Coverage> = {}): coverageApi.Coverage => ({
  id: 'cv1', patient_id: 'p1', file_type: 'cash', discount_pct: null, insurance_company: null, insurance_class: null, policy_number: null,
  policy_name: null, member_number: null, card_expiry: null, copay_pct: null, medication_copay_pct: null, is_current: true,
  valid_from: '2026-09-01', valid_to: null, recorded_by: { id: 'u3', name: 'Rana Reception', name_ar: null }, status: 'valid',
  created_at: '2026-09-01T08:00:00.000Z', ...over,
});

/** Every hub grant: the owner fixture plus the chart and plan grants it lacks. */
const hubOwner = { ...adminUser, permissions: [...adminUser.permissions, 'dental_chart:read', 'dental_chart:write', 'treatment_plans:read', 'treatment_plans:write'] };
hubOwner.scopes = Object.fromEntries(hubOwner.permissions.map((p) => [p, 'all']));

/** Shows where the router is and offers the browser's Back. */
const LocationProbe = () => {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <div>
      <p data-testid="location">{`${location.pathname}${location.search}${location.hash}`}</p>
      <button type="button" onClick={() => navigate(-1)}>
        browser back
      </button>
    </div>
  );
};

const Where = () => {
  const location = useLocation();
  return <p>target {location.pathname}{location.search}</p>;
};

const renderHub = ({ route = '/patients/p1', user = hubOwner, extraRoutes }: { route?: string; user?: typeof adminUser; extraRoutes?: React.ReactNode } = {}) =>
  renderPage(
    <>
      <PatientHub />
      <LocationProbe />
    </>,
    {
      route,
      path: '/patients/:id',
      user,
      extraRoutes: (
        <>
          <Route path="/encounters/:id" element={<Where />} />
          <Route path="/encounters" element={<Where />} />
          <Route path="/treatment-plans/:id" element={<Where />} />
          <Route path="/treatment-plans" element={<Where />} />
          <Route path="/patients/:patientId/perio/:examId" element={<Where />} />
          <Route path="/patients/:id/edit" element={<Where />} />
          {extraRoutes}
        </>
      ),
    }
  );

const header = () => within(screen.getByTestId('hub-header'));
const findHeader = async () => within(await screen.findByTestId('hub-header'));

/** #407: the pinned header is compact from the first paint, so a test that wants the rest of the identity opens it first. */
const openHeaderDetails = async () => {
  const pinned = within(await screen.findByTestId('hub-header'));
  const toggle = pinned.queryByRole('button', { name: 'Show details' });
  if (toggle) fireEvent.click(toggle);
};
const tabs = () => within(screen.getByRole('tablist', { name: 'Patient sections' }));
const tabNames = () => tabs().getAllByRole('tab').map((t) => t.textContent);
const selectedTab = () => tabs().getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true')?.textContent;
const location = () => screen.getByTestId('location').textContent;
const openTab = async (name: string) => userEvent.click(await screen.findByRole('tab', { name }));

describe('<PatientHub>', () => {
  beforeEach(() => {
    vi.mocked(careEpisodesApi.policyStatus).mockReset().mockResolvedValue({ strict: false });
    vi.mocked(patientsApi.summary).mockReset().mockResolvedValue(summaryFor());
    vi.mocked(patientsApi.timeline).mockReset().mockResolvedValue({ items: [], types: ['appointment', 'audit'], next_cursor: null });
    vi.mocked(dentalApi.getChart).mockReset();
    vi.mocked(dentalApi.listTeeth).mockReset();
    vi.mocked(dentalApi.initChart).mockReset();
    vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(documentsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(documentsApi.toothCounts).mockReset().mockResolvedValue({});
    vi.mocked(documentsApi.get).mockReset();
    vi.mocked(documentsApi.fetchFile).mockReset();
    vi.mocked(perioApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(microbiologyApi.listForPatient).mockReset().mockResolvedValue([]);
    vi.mocked(perioApi.create).mockReset();
    vi.mocked(appointmentsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(appointmentsApi.get).mockReset().mockResolvedValue(appointmentRow());
    // Nothing due by default: a doctor's walk-in starts the visit directly (MVP v1.37 §8 rule 22).
    vi.mocked(appointmentsApi.visitCategory).mockReset().mockResolvedValue({ category: 'follow_up', anchor: null, follow_ups_since: 0, last_follow_up_date: null, window_days: 14, consultation_fee: '0.00', checkin_payment_required: true });
    vi.mocked(encountersApi.create).mockReset();
    vi.mocked(encountersApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(coverageApi.history).mockReset().mockResolvedValue([]);
    vi.mocked(coverageApi.save).mockReset();
    vi.mocked(insuranceCompaniesApi.list).mockReset().mockResolvedValue([]);
  });

  // ---- header (FR-001, FR-009–FR-011)---------------------------------------------------------------
  describe('pinned header', () => {
    it('pins the name in both languages, number, age, gender, phone and the alert chips', async () => {
      vi.mocked(patientsApi.summary).mockResolvedValue(
        summaryFor({ patient: { ...PATIENT, allergies: ['Penicillin'], chronic_conditions: ['Diabetes'], current_medications: ['Metformin'], no_show_flag: true, national_id: '1029384756' } })
      );
      renderHub();
      await openHeaderDetails();
      await screen.findByTestId('hub-header');
      expect(screen.getByTestId('hub-header').className).toMatch(/\bsticky\b/);
      const h = header();
      expect(h.getByText('Sara Ali')).toBeInTheDocument();
      expect(h.getByText('سارة علي')).toBeInTheDocument();
      expect(h.getByText('P-00001')).toBeInTheDocument();
      expect(h.getByText(`${ageParts(PATIENT.date_of_birth!)!.years} years`)).toBeInTheDocument();
      expect(h.getByText('Female')).toBeInTheDocument();
      expect(h.getByText('+966500000001')).toBeInTheDocument();
      expect(h.getByText(/1029384756/)).toBeInTheDocument();
      for (const text of [/Penicillin/, /Diabetes/, /Metformin/, /Repeated no-shows/]) {
        const chip = h.getByText(text).closest('button') as HTMLElement;
        expect(chip.querySelector('svg')).not.toBeNull();
      }
    });

    // #407: the pinned header measured 239 px of a 736 px content area at 1280 and 328 px at 390 (Arabic), and at 390 it did
    // not condense until the page had scrolled past those 328 px. It is one line plus the tabs from the first paint now, every
    // FR-001 field still reachable (*Show details*), the primary action a button and the rest in the *More* menu.
    it('is one line plus the tabs from the first paint, every field still reachable, and stays compact while the page scrolls', async () => {
      const user = userEvent.setup();
      const main = document.createElement('div');
      main.id = 'app-main';
      document.body.appendChild(main);
      const scrollTo = (top: number) => {
        Object.defineProperty(main, 'scrollTop', { configurable: true, value: top });
        fireEvent.scroll(main);
      };
      try {
        vi.mocked(patientsApi.summary).mockResolvedValue(
          summaryFor({ patient: { ...PATIENT, allergies: ['Penicillin'], no_show_flag: true, nationality: 'JO', national_id: '1029384756' }, coverage: null })
        );
        renderHub();
        const pinned = await screen.findByTestId('hub-header');
        expect(pinned).toHaveAttribute('data-condensed', 'true');
        // The rest of the identity is one press away, at rest as well as while scrolled.
        fireEvent.click(header().getByRole('button', { name: 'Show details' }));
        await header().findByText('Jordan');
        fireEvent.click(header().getByRole('button', { name: 'Hide details' }));

        scrollTo(600);
        await waitFor(() => expect(pinned).toHaveAttribute('data-condensed', 'true'));
        const h = header();
        // Who the patient is, in one line: name, number, age, gender, phone and the alerts.
        expect(h.getByRole('heading', { level: 1 })).toHaveTextContent('Sara Ali');
        expect(h.getByText('P-00001')).toBeInTheDocument();
        expect(h.getByText(`${ageParts(PATIENT.date_of_birth!)!.years} years`)).toBeInTheDocument();
        expect(h.getByText('Female')).toBeInTheDocument();
        expect(h.getByText('+966500000001')).toBeInTheDocument();
        expect(h.getByRole('button', { name: /Penicillin/ })).toBeInTheDocument();
        expect(h.getByRole('button', { name: /Repeated no-shows/ })).toBeInTheDocument();
        // The clinical glance chips stay on the line - the next appointment and the periodontal status are what a clinic reads
        // at a glance - while the rest of the identity waits behind Show details.
        expect(h.queryByText('Jordan')).toBeNull();
        expect(h.getByRole('button', { name: /Next:/ })).toBeInTheDocument();
        expect(h.getByRole('button', { name: /BOP/ })).toBeInTheDocument();
        expect(h.getByRole('tablist', { name: 'Patient sections' })).toBeInTheDocument();

        // #407: the patient's primary action stays on the compact line as a button - the thing done most often on this
        // page is not one press behind *More* - and the rest of the quick actions stay in the menu.
        expect(h.getByRole('button', { name: 'Book appointment' })).toBeInTheDocument();
        await user.click(h.getByRole('button', { name: 'More' }));
        expect(await screen.findByRole('button', { name: 'Edit patient' })).toBeInTheDocument();
        await user.keyboard('{Escape}');

        const show = h.getByRole('button', { name: 'Show details' });
        expect(show).toHaveAttribute('aria-expanded', 'false');
        await user.click(show);
        expect(h.getByText('Jordan')).toBeInTheDocument();
        expect(h.getByText(/1029384756/)).toBeInTheDocument();
        expect(h.getByRole('button', { name: /Next:/ })).toBeInTheDocument();
        expect(h.getByRole('button', { name: /BOP/ })).toBeInTheDocument();
        expect(h.getByRole('button', { name: 'File type: Cash' })).toBeInTheDocument();
        expect(h.getByRole('button', { name: 'Hide details' })).toHaveAttribute('aria-expanded', 'true');
        await user.click(h.getByRole('button', { name: 'Hide details' }));
        expect(h.queryByText('Jordan')).toBeNull();

        // A More menu left open does not follow the header into the next scroll. The primary action is on the line itself now,
        // so what proves the menu opened is an entry only the menu has.
        await user.click(h.getByRole('button', { name: 'More' }));
        expect(await screen.findByRole('button', { name: 'Edit patient' })).toBeInTheDocument();
        await user.keyboard('{Escape}');
        scrollTo(0);
        await waitFor(() => expect(pinned).toHaveAttribute('data-condensed', 'true'));
        // Back at the top it is the same compact line: the details stay where the person left them, closed.
        expect(header().getByRole('button', { name: 'Show details' })).toBeInTheDocument();
        scrollTo(600);
        await waitFor(() => expect(pinned).toHaveAttribute('data-condensed', 'true'));
        expect(header().getByRole('button', { name: 'More' })).toHaveAttribute('aria-expanded', 'false');
        scrollTo(0);
        await waitFor(() => expect(pinned).toHaveAttribute('data-condensed', 'true'));
        expect(header().getByRole('button', { name: 'Show details' })).toBeInTheDocument();
        expect(header().getByRole('button', { name: 'Book appointment' })).toBeInTheDocument();
      } finally {
        main.remove();
      }
    });

    it('shows imported medical notes as an alert whose chip opens the full text (MVP v1.41 §7 rule 7, audit CLN-01)', async () => {
      const user = userEvent.setup();
      vi.mocked(patientsApi.summary).mockResolvedValue(summaryFor({ patient: { ...PATIENT, medical_notes: 'On warfarin since 2024; pacemaker' } }));
      renderHub();
      await user.click(await (await findHeader()).findByRole('button', { name: /Medical notes/ }));
      const note = await screen.findByRole('dialog', { name: 'Medical notes' });
      expect(within(note).getByText('On warfarin since 2024; pacemaker')).toBeInTheDocument();
      // The Overview's alerts card lists it too.
      expect(screen.getAllByText('On warfarin since 2024; pacemaker').length).toBeGreaterThanOrEqual(2);
    });

    it('lists an alert\'s items from its chip', async () => {
      const user = userEvent.setup();
      vi.mocked(patientsApi.summary).mockResolvedValue(summaryFor({ patient: { ...PATIENT, allergies: ['Penicillin', 'Latex'] } }));
      renderHub();
      await user.click(await (await findHeader()).findByRole('button', { name: /Allergies/ }));
      const list = await screen.findByRole('dialog', { name: 'Allergies' });
      expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Penicillin', 'Latex']);
    });

    it('shows the next appointment and opens it in the appointment dialog', async () => {
      const user = userEvent.setup();
      renderHub();
      await openHeaderDetails();
      const chip = await (await findHeader()).findByRole('button', { name: /Next:/ });
      expect(chip).toHaveTextContent('09:00');
      expect(chip).toHaveTextContent('Dina Doctor');
      await user.click(chip);
      expect(appointmentsApi.get).toHaveBeenCalledWith('a1');
      expect(within(await screen.findByRole('dialog')).getByText(/APT-00001/)).toBeInTheDocument();
    });

    it('shows the periodontal status and opens the Periodontal tab from it', async () => {
      const user = userEvent.setup();
      renderHub();
      await openHeaderDetails();
      const chip = await (await findHeader()).findByRole('button', { name: /BOP/ });
      expect(chip).toHaveTextContent('18.5%');
      await user.click(chip);
      expect(selectedTab()).toBe('Periodontal');
      expect(location()).toBe('/patients/p1?tab=perio');
    });

    it('shows the status of an inactive patient and offers none of the actions the system refuses (FR-011)', async () => {
      vi.mocked(patientsApi.summary).mockResolvedValue(summaryFor({ patient: { ...PATIENT, status: 'inactive' } }));
      renderHub();
      await openHeaderDetails();
      await (await findHeader()).findByText('Sara Ali');
      expect(header().getByText('Inactive')).toBeInTheDocument();
      for (const name of ['Book appointment', 'Walk-in visit', 'New treatment plan', 'New perio exam']) expect(screen.queryByRole('button', { name })).toBeNull();
      expect(screen.getByRole('button', { name: 'Edit patient' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Upload document' })).toBeInTheDocument();
    });

    it('shows no billing item until billing exists (FR-010)', async () => {
      renderHub();
      await (await findHeader()).findByText('Sara Ali');
      for (const text of ['Total billed', 'Outstanding', 'Record payment', 'Balance']) expect(screen.queryByText(text)).toBeNull();
    });

    it('shows the not-found message for a 404', async () => {
      vi.mocked(patientsApi.summary).mockRejectedValue(makeApiError(404, 'Patient not found'));
      renderHub({ route: '/patients/missing' });
      expect(await screen.findByText('Patient not found')).toBeInTheDocument();
    });
  });

  // ---- tabs (FR-002, FR-003, MVP v1.16 §7 rule 9) ------------------------------------------------------
  describe('tabs', () => {
    it('offers every tab the user may read, Overview selected', async () => {
      renderHub();
      await screen.findByRole('tablist', { name: 'Patient sections' });
      expect(tabNames()).toEqual(['Overview', 'Visits', 'Appointments', 'Chart', 'Periodontal', 'Plans', 'Documents', 'Timeline']);
      expect(selectedTab()).toBe('Overview');
    });

    it('reads nothing for a tab until it is opened, and keeps an opened tab mounted', async () => {
      renderHub();
      await screen.findByText('Upper arch');
      expect(patientsApi.summary).toHaveBeenCalledWith('p1');
      for (const fn of [treatmentPlansApi.listForPatient, perioApi.list, documentsApi.list, dentalApi.getChart, patientsApi.timeline, encountersApi.list, appointmentsApi.list]) {
        expect(fn).not.toHaveBeenCalled();
      }
      await openTab('Plans');
      await waitFor(() => expect(treatmentPlansApi.listForPatient).toHaveBeenCalledTimes(1));
      expect(perioApi.list).not.toHaveBeenCalled();
      await openTab('Overview');
      await openTab('Plans');
      expect(treatmentPlansApi.listForPatient).toHaveBeenCalledTimes(1);
      expect(patientsApi.summary).toHaveBeenCalledTimes(1);
    });

    it('carries the tab in the address: a link opens on it and Back returns to the previous tab', async () => {
      const user = userEvent.setup();
      vi.mocked(perioApi.list).mockResolvedValue([examRow({ id: 'x1' })]);
      renderHub({ route: '/patients/p1?tab=perio' });
      await waitFor(() => expect(selectedTab()).toBe('Periodontal'));
      await waitFor(() => expect(perioApi.list).toHaveBeenCalledWith('p1'));
      await openTab('Plans');
      expect(location()).toBe('/patients/p1?tab=plans');
      expect(selectedTab()).toBe('Plans');
      await user.click(screen.getByRole('button', { name: 'browser back' }));
      await waitFor(() => expect(selectedTab()).toBe('Periodontal'));
      expect(location()).toBe('/patients/p1?tab=perio');
      await openTab('Overview');
      expect(location()).toBe('/patients/p1');
    });

    it('opens the matching tab for an old #section link (#perio)', async () => {
      renderHub({ route: '/patients/p1#perio' });
      await waitFor(() => expect(selectedTab()).toBe('Periodontal'));
      await waitFor(() => expect(location()).toBe('/patients/p1?tab=perio'));
    });

    it('maps the old section anchors to tabs', () => {
      expect(['#overview', '#plans', '#chart', '#perio', '#documents', '#timeline', '#nothing', ''].map(hubTabFromHash)).toEqual([
        'overview', 'plans', 'chart', 'perio', 'documents', 'timeline', null, null,
      ]);
    });

    it('gives a receptionist no clinical tab, and a link to one lands on Overview', async () => {
      vi.mocked(patientsApi.summary).mockResolvedValue(receptionistSummary());
      renderHub({ route: '/patients/p1?tab=perio', user: receptionistUser });
      await screen.findByRole('tablist', { name: 'Patient sections' });
      expect(tabNames()).toEqual(['Overview', 'Appointments', 'Documents', 'Timeline']);
      expect(selectedTab()).toBe('Overview');
      expect(perioApi.list).not.toHaveBeenCalled();
      expect(screen.queryByText('Open findings')).toBeNull();
      // Smoke walk 1: the address says what is shown — the refused tab is replaced, not added to the history.
      await waitFor(() => expect(location()).toBe('/patients/p1'));
    });

    it('replaces an unknown tab in the address with the tab shown', async () => {
      renderHub({ route: '/patients/p1?tab=billing&coverage=0' });
      await screen.findByRole('tablist', { name: 'Patient sections' });
      expect(selectedTab()).toBe('Overview');
      await waitFor(() => expect(location()).toBe('/patients/p1?coverage=0'));
    });

    it('labels the tabs in Arabic', async () => {
      await switchLanguage('ar');
      renderHub();
      await screen.findByRole('tablist', { name: 'أقسام ملف المريض' });
      expect(screen.getByRole('tab', { name: 'نظرة عامة' })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('tab', { name: 'دواعم السن' })).toBeInTheDocument();
    });
  });

  // ---- Overview (FR-004) --------------------------------------------------------------------------------
  describe('Overview', () => {
    it('names the teeth of an open finding in the chart notation — stored 14 is FDI 26 (audit 2026-10-25 CLN-02)', async () => {
      renderHub({ user: { ...hubOwner, preferences: { tooth_label_mode: 'fdi' } } as typeof adminUser });
      expect(await screen.findByText('Teeth 26')).toBeInTheDocument();
      expect(screen.queryByText('Teeth 14')).toBeNull();
    });

    it('links the visits and findings to the visit', async () => {
      const user = userEvent.setup();
      renderHub();
      await user.click(await screen.findByRole('link', { name: /ENC-00001/ }));
      expect(await screen.findByText('target /encounters/e1?from=overview')).toBeInTheDocument();
      cleanup();
      renderHub();
      await user.click(await screen.findByRole('link', { name: /Suspected caries/ }));
      expect(await screen.findByText('target /encounters/e1?from=overview')).toBeInTheDocument();
    });

    it('links an active plan with its progress, and the last perio exam', async () => {
      const user = userEvent.setup();
      renderHub();
      const plan = await screen.findByRole('link', { name: /Upper arch/ });
      expect(plan).toHaveTextContent('1 of 4 items');
      await user.click(plan);
      expect(await screen.findByText('target /treatment-plans/tp1?from=overview')).toBeInTheDocument();
      cleanup();
      renderHub();
      await user.click(await screen.findByRole('link', { name: /Last exam/ }));
      expect(await screen.findByText('target /patients/p1/perio/x2?from=overview')).toBeInTheDocument();
    });

    it('shows the perio change since the exam before', async () => {
      renderHub();
      const card = (await screen.findByRole('heading', { name: 'Periodontal' })).closest('section') as HTMLElement;
      expect(within(card).getByText('18.5%')).toBeInTheDocument();
      expect(within(card).getByText(/−11\.5/)).toBeInTheDocument();
      expect(within(card).getAllByText('Improved').length).toBeGreaterThan(0);
    });

    it('opens the Chart tab from a condition type', async () => {
      const user = userEvent.setup();
      vi.mocked(dentalApi.getChart).mockResolvedValue(null);
      renderHub();
      await user.click(await screen.findByRole('button', { name: /Caries/ }));
      expect(selectedTab()).toBe('Chart');
      expect(location()).toBe('/patients/p1?tab=chart');
    });

    it('opens an upcoming appointment in the dialog and a recent document in the viewer', async () => {
      const user = userEvent.setup();
      vi.mocked(documentsApi.get).mockRejectedValue(makeApiError(404, 'gone'));
      renderHub();
      const upcoming = (await screen.findByRole('heading', { name: 'Upcoming appointments' })).closest('section') as HTMLElement;
      await user.click(within(upcoming).getByRole('button', { name: /09:00/ }));
      expect(await screen.findByRole('dialog')).toHaveTextContent('APT-00001');
      await user.click(within(screen.getByRole('dialog')).getAllByRole('button', { name: 'Close' })[0]);
      await user.click(screen.getByRole('button', { name: /Bitewing/ }));
      await waitFor(() => expect(documentsApi.get).toHaveBeenCalledWith('d1'));
    });

    it('shows the latest intake and the patient details', async () => {
      vi.mocked(patientsApi.summary).mockResolvedValue(summaryFor({ patient: { ...PATIENT, last_visit_date: '2026-09-01T00:00:00.000Z', email: 'sara@example.com' } }));
      renderHub();
      const intake = (await screen.findByRole('heading', { name: 'Latest intake' })).closest('section') as HTMLElement;
      expect(intake).toHaveTextContent('120/80');
      expect(screen.getByText('VIP')).toBeInTheDocument();
      expect(screen.getByText('01/09/2026')).toBeInTheDocument();
      expect(screen.getByText('sara@example.com')).toBeInTheDocument();
    });

    it('leaves out the cards whose part the user may not read', async () => {
      vi.mocked(patientsApi.summary).mockResolvedValue(receptionistSummary());
      renderHub({ user: receptionistUser });
      await screen.findByRole('heading', { name: 'Upcoming appointments' });
      expect(screen.getByRole('heading', { name: 'Latest intake' })).toBeInTheDocument();
      for (const name of ['Open findings', 'Conditions by type', 'Periodontal', 'Recent visits', 'Active plans', 'Recent documents']) {
        expect(screen.queryByRole('heading', { name })).toBeNull();
      }
    });

    // Owner's request 2026-11-23: an empty part has no card; nothing recorded at all = one line.
    it('hides the cards with nothing in them', async () => {
      vi.mocked(patientsApi.summary).mockResolvedValue(
        summaryFor({ next_appointment: null, upcoming_appointments: [], recent_encounters: [], open_findings: [], conditions_by_type: {}, perio: null, active_plans: [], recent_documents: [], intake: null })
      );
      renderHub();
      expect(await screen.findByRole('heading', { name: 'Patient details' })).toBeInTheDocument();
      for (const name of ['Clinical alerts', 'Open findings', 'Conditions by type', 'Latest intake', 'Active plans', 'Periodontal', 'Recent visits', 'Upcoming appointments', 'Recent documents']) {
        expect(screen.queryByRole('heading', { name })).toBeNull();
      }
      for (const text of ['No clinical alerts', 'No open findings', 'No intake recorded', 'No visits yet', 'No documents']) expect(screen.queryByText(text)).toBeNull();
      expect(screen.queryByText('Nothing recorded for this patient yet')).toBeNull();
    });

    it('shows one line for a patient with nothing recorded yet', async () => {
      vi.mocked(patientsApi.summary).mockResolvedValue(
        summaryFor({
          patient: { ...PATIENT, email: null, date_of_birth: null, last_visit_date: null, tags: [] },
          next_appointment: null, upcoming_appointments: [], recent_encounters: [], open_findings: [], conditions_by_type: {}, perio: null, active_plans: [], recent_documents: [], intake: null,
        })
      );
      renderHub();
      expect(await screen.findByText('Nothing recorded for this patient yet')).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Patient details' })).toBeNull();
    });
  });

  // ---- quick actions (FR-009) -----------------------------------------------------------------------------
  describe('quick actions', () => {
    it('offers New treatment plan only to a treatment_plans writer', async () => {
      renderHub();
      await openHeaderDetails();
      expect(await screen.findByRole('button', { name: 'New treatment plan' })).toBeInTheDocument();
      cleanup();
      renderHub({ user: adminUser });
      await (await findHeader()).findByText('Sara Ali');
      expect(screen.queryByRole('button', { name: 'New treatment plan' })).toBeNull();
    });

    it('offers Edit patient to users who may update patients, not to a doctor (013 B008-2)', async () => {
      const user = userEvent.setup();
      renderHub();
      await openHeaderDetails();
      await user.click(await screen.findByRole('button', { name: 'Edit patient' }));
      expect(await screen.findByText('target /patients/p1/edit')).toBeInTheDocument();
      cleanup();
      renderHub({ user: doctorUser });
      await (await findHeader()).findByText('Sara Ali');
      expect(screen.queryByRole('button', { name: 'Edit patient' })).toBeNull();
    });

    it('starts the visit of the appointment checked in to this provider today (B009-7)', async () => {
      const user = userEvent.setup();
      vi.mocked(patientsApi.summary).mockResolvedValue(
        summaryFor({ upcoming_appointments: [summaryAppointment({ id: 'a7', status: 'checked_in', date: localToday(), start_time: '10:30', provider: { id: 'u2', name: 'Dina Doctor', name_ar: null } })] })
      );
      vi.mocked(encountersApi.create).mockResolvedValue({ id: 'e7' } as never);
      renderHub({ user: doctorUser });
      await openHeaderDetails();
      const card = await screen.findByTestId('todays-appointment');
      expect(card).toHaveTextContent('Checked in 10:30 · Dina Doctor');
      await user.click(within(card).getByRole('button', { name: 'Open visit' }));
      expect(encountersApi.create).toHaveBeenCalledWith({ appointment_id: 'a7' });
      expect(await screen.findByText('target /encounters/e7?from=overview')).toBeInTheDocument();
    });

    it('offers a walk-in visit when nothing is waiting (B009-7)', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.create).mockResolvedValue({ id: 'e8' } as never);
      renderHub({ user: doctorUser });
      await openHeaderDetails();
      await user.click(await screen.findByRole('button', { name: 'Walk-in visit' }));
      expect(screen.queryByTestId('todays-appointment')).toBeNull();
      expect(encountersApi.create).toHaveBeenCalledWith({ patient_id: 'p1' });
      expect(await screen.findByText('target /encounters/e8?from=overview')).toBeInTheDocument();
    });

    // Owner 2026-10-23 (MVP v1.37 §8 rule 22): while the consultation is due first, the doctor's walk-in goes through the desk.
    // The doctor role checks in its own patients (Appointments Update, own scope) — the shared mock leaves that grant out.
    const deskDoctor = { ...doctorUser, permissions: [...doctorUser.permissions, 'appointments:update'], scopes: { ...doctorUser.scopes, 'appointments:update': 'own' } };
    it('offers a doctor Walk-in check-in (themselves chosen) instead of Walk-in visit while the consultation is due first', async () => {
      const user = userEvent.setup();
      vi.mocked(appointmentsApi.visitCategory).mockResolvedValue({ category: 'new_consultation', anchor: null, follow_ups_since: 0, last_follow_up_date: null, window_days: 14, consultation_fee: '150.00', checkin_payment_required: true });
      renderHub({ user: deskDoctor as typeof doctorUser });
      await openHeaderDetails();
      await user.click(await screen.findByRole('button', { name: 'Walk-in check-in' }));
      expect(screen.queryByRole('button', { name: 'Walk-in visit' })).toBeNull();
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByRole('button', { name: 'Check in' })).toBeInTheDocument();
      expect(encountersApi.create).not.toHaveBeenCalled();
    });

    it('turns a refused walk-in visit (409, payment first) into the walk-in check-in', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.create).mockRejectedValue(makeApiError(409, 'This clinic collects the consultation before the visit.', { patient_id: 'This clinic collects the consultation before the visit.' }));
      renderHub({ user: deskDoctor as typeof doctorUser });
      await openHeaderDetails();
      await user.click(await screen.findByRole('button', { name: 'Walk-in visit' }));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
    });

    it('offers no visit actions to a non-provider owner (B009-6)', async () => {
      renderHub({ user: ownerNonProvider });
      await (await findHeader()).findByText('Sara Ali');
      expect(screen.queryByRole('button', { name: 'Walk-in visit' })).toBeNull();
      expect(screen.queryByTestId('todays-appointment')).toBeNull();
    });

    it('opens the upload dialog with the files picked from Upload document (014 S012-1), and offers none without upload access', async () => {
      renderHub();
      await openHeaderDetails();
      await screen.findByRole('button', { name: 'Upload document' });
      await userEvent.upload(screen.getByTestId('hub-upload-document-input'), new File(['x'], 'bitewing.jpg', { type: 'image/jpeg' }));
      expect(within(await screen.findByRole('dialog')).getByText('bitewing.jpg')).toBeInTheDocument();
      cleanup();
      renderHub({ user: { ...hubOwner, permissions: hubOwner.permissions.filter((p) => p !== 'documents:upload') } });
      await (await findHeader()).findByText('Sara Ali');
      expect(screen.queryByRole('button', { name: 'Upload document' })).toBeNull();
    });

    it('starts a perio exam from New perio exam: a provider at once, anyone else after naming the examiner', async () => {
      const user = userEvent.setup();
      vi.mocked(perioApi.create).mockResolvedValue({ id: 'nx' } as never);
      renderHub({ user: { ...hubOwner, is_provider: true } });
      await openHeaderDetails();
      await user.click(await screen.findByRole('button', { name: 'New perio exam' }));
      expect(perioApi.create).toHaveBeenCalledWith('p1', {});
      expect(await screen.findByText('target /patients/p1/perio/nx')).toBeInTheDocument();
      cleanup();
      vi.mocked(perioApi.create).mockClear();
      vi.mocked(providersApi.list).mockResolvedValue([{ id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, email: 'd@x', specialty: null, branch_id: 'b1' } as providersApi.Provider]);
      renderHub({ user: { ...hubOwner, is_provider: false } });
      await openHeaderDetails();
      await user.click(await screen.findByRole('button', { name: 'New perio exam' }));
      const dialog = await screen.findByRole('dialog');
      expect(perioApi.create).not.toHaveBeenCalled();
      await waitFor(() => expect(within(dialog).getByLabelText('Examiner')).toHaveValue('u2'));
      await user.click(within(dialog).getByRole('button', { name: 'Start exam' }));
      await waitFor(() => expect(perioApi.create).toHaveBeenCalledWith('p1', { examiner_id: 'u2' }));
    });

    describe('walk-in check-in for the front desk', () => {
      const front = { ...receptionistUser, permissions: [...receptionistUser.permissions, 'appointments:update'] };
      const provider = { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, email: 'd@x', specialty: null, branch_id: 'b1' } as providersApi.Provider;

      beforeEach(() => {
        vi.mocked(patientsApi.summary).mockResolvedValue(receptionistSummary());
        vi.mocked(providersApi.list).mockResolvedValue([provider]);
        vi.mocked(appointmentsApi.nextAvailable).mockReset();
        vi.mocked(appointmentsApi.walkIn).mockReset().mockResolvedValue({ id: 'a9', start_time: '10:30', status: 'checked_in', warnings: [] } as unknown as Awaited<ReturnType<typeof appointmentsApi.walkIn>>);
      });

      it('is offered to a receptionist (no visit start) and not to a provider', async () => {
        renderHub({ user: front });
        await openHeaderDetails();
        await (await findHeader()).findByText('Sara Ali');
        expect(screen.getByRole('button', { name: 'Walk-in check-in' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Walk-in visit' })).toBeNull();
      });

      it('owner 2026-10-23 (MVP v1.37 §8 rule 23): checks the patient in now as a walk-in — no free-slot search', async () => {
        const user = userEvent.setup();
        renderHub({ user: front });
        await openHeaderDetails();
        await user.click(await screen.findByRole('button', { name: 'Walk-in check-in' }));
        const dialog = await screen.findByRole('dialog');
        await waitFor(() => expect(within(dialog).getByLabelText('Provider')).toHaveValue('u2'));
        await user.click(within(dialog).getByRole('button', { name: 'Check in' }));
        await waitFor(() => expect(appointmentsApi.walkIn).toHaveBeenCalledWith(expect.objectContaining({ patient_id: 'p1', provider_id: 'u2' })));
        expect(appointmentsApi.nextAvailable).not.toHaveBeenCalled();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      });

      it('reception notes N1: with several doctors none is picked for reception — Check in waits for a choice', async () => {
        const user = userEvent.setup();
        const second = { ...provider, id: 'u3', first_name: 'Omar', last_name: 'Dentist' } as providersApi.Provider;
        vi.mocked(providersApi.list).mockResolvedValue([provider, second]);
        renderHub({ user: front });
        await openHeaderDetails();
        await user.click(await screen.findByRole('button', { name: 'Walk-in check-in' }));
        const dialog = await screen.findByRole('dialog');
        await within(dialog).findByRole('option', { name: 'Omar Dentist' });
        expect(within(dialog).getByLabelText('Provider')).toHaveValue('');
        expect(within(dialog).getByRole('button', { name: 'Check in' })).toBeDisabled();

        await user.selectOptions(within(dialog).getByLabelText('Provider'), 'u3');
        await user.click(within(dialog).getByRole('button', { name: 'Check in' }));
        await waitFor(() => expect(appointmentsApi.walkIn).toHaveBeenCalledWith(expect.objectContaining({ provider_id: 'u3' })));
      });

      it('shows the server refusal in the dialog and stays open', async () => {
        const user = userEvent.setup();
        vi.mocked(appointmentsApi.walkIn).mockRejectedValue(makeApiError(400, 'This doctor is not a provider.'));
        renderHub({ user: front });
        await openHeaderDetails();
        await user.click(await screen.findByRole('button', { name: 'Walk-in check-in' }));
        const dialog = await screen.findByRole('dialog');
        await waitFor(() => expect(within(dialog).getByLabelText('Provider')).toHaveValue('u2'));
        await user.click(within(dialog).getByRole('button', { name: 'Check in' }));
        expect(await within(dialog).findByText('This doctor is not a provider.')).toBeInTheDocument();
      });

      it('is not offered without appointment booking rights', async () => {
        renderHub({ user: { ...receptionistUser, permissions: ['patients:read', 'appointments:read'] } });
        await (await findHeader()).findByText('Sara Ali');
        expect(screen.queryByRole('button', { name: 'Walk-in check-in' })).toBeNull();
      });

      it('037: opens by itself for ?walk_in=1 (*Register and check in* lands here)', async () => {
        renderHub({ user: front, route: '/patients/p1?walk_in=1' });
        const dialog = await screen.findByRole('dialog');
        await waitFor(() => expect(within(dialog).getByLabelText('Provider')).toHaveValue('u2'));
        expect(within(dialog).getByRole('button', { name: 'Check in' })).toBeInTheDocument();
      });
    });
  });

  // ---- tab contents moved from the old profile (T031) ---------------------------------------------------
  describe('Chart tab', () => {
    const chartWriter = { ...hubOwner, roles: ['doctor'] };
    const reader = { ...adminUser, roles: ['assistant'], permissions: ['patients:read', 'dental_chart:read'] };

    const toothWithCondition: dentalApi.Tooth = {
      id: 't14', dental_chart_id: 'chart1', tooth_number: 14, status: 'present', notes: null, dentition: 'permanent', type: 'molar',
      universal_label: '14', fdi: 26, valid_surfaces: ['M', 'D', 'B', 'L', 'O'], procedures: [], procedure_count: 0,
      conditions: [{
        id: 'c1', tooth_record_id: 't14', encounter_id: null, condition: 'caries', surfaces: ['M', 'O'], severity: 'moderate',
        description: null, status: 'active', diagnosed_at: '2026-09-23T10:00:00.000Z', resolved_at: null, encounter: null,
      }],
    };

    const openToothPanel = async (user: typeof adminUser) => {
      vi.mocked(dentalApi.getChart).mockResolvedValue({ id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '', created_at: '' });
      vi.mocked(dentalApi.listTeeth).mockResolvedValue([toothWithCondition]);
      vi.mocked(dentalApi.toothProcedures).mockResolvedValue([]);
      renderHub({ route: '/patients/p1?tab=chart', user });
      await userEvent.click(await screen.findByRole('button', { name: /^Tooth 14,/ }));
      await screen.findByText('Caries (M, O)');
    };

    it('shows the empty state with Initialise chart for a writer', async () => {
      vi.mocked(dentalApi.getChart).mockResolvedValue(null);
      renderHub({ route: '/patients/p1?tab=chart', user: chartWriter });
      expect(await screen.findByText('No dental chart yet')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Initialise chart' })).toBeInTheDocument();
    });

    it('starts a child chart for a five-year-old, and lets the dentist choose adult (B010-3)', async () => {
      const fiveYearsAgo = `${new Date().getFullYear() - 5}-01-15`;
      vi.mocked(patientsApi.summary).mockResolvedValue(summaryFor({ patient: { ...PATIENT, date_of_birth: `${fiveYearsAgo}T00:00:00.000Z` } }));
      vi.mocked(dentalApi.getChart).mockResolvedValue(null);
      vi.mocked(dentalApi.initChart).mockResolvedValue({} as never);
      renderHub({ route: '/patients/p1?tab=chart', user: chartWriter });
      const type = await screen.findByLabelText('Chart type');
      expect(type).toHaveValue('child');
      await userEvent.selectOptions(type, 'adult');
      await userEvent.click(screen.getByRole('button', { name: 'Initialise chart' }));
      expect(dentalApi.initChart).toHaveBeenCalledWith('p1', { chart_type: 'adult' });
    });

    it('offers Edit on each condition to a writer and opens the edit dialog', async () => {
      await openToothPanel(chartWriter);
      await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
      expect(await screen.findByText('Edit condition')).toBeInTheDocument();
    });

    it('does not offer Edit to a reader, who sees the read-only notice', async () => {
      await openToothPanel(reader);
      expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
      expect(screen.getByText('You have read-only access to this dental chart.')).toBeInTheDocument();
    });

    it('is not offered to a receptionist, and the chart is never read', async () => {
      vi.mocked(patientsApi.summary).mockResolvedValue(receptionistSummary());
      renderHub({ route: '/patients/p1?tab=chart', user: { ...adminUser, roles: ['receptionist'], permissions: ['patients:read', 'appointments:read'] } });
      await (await findHeader()).findByText('Sara Ali');
      expect(screen.queryByRole('tab', { name: 'Chart' })).toBeNull();
      expect(dentalApi.getChart).not.toHaveBeenCalled();
    });
  });

  describe('Plans tab', () => {
    const planSummary = (over: Partial<treatmentPlansApi.PlanSummary> = {}): treatmentPlansApi.PlanSummary => ({
      id: 'tp1', plan_number: 'TP-00001', title: 'Full mouth plan', status: 'in_progress',
      patient: { id: 'p1', first_name: 'Sara', last_name: 'Ali', patient_number: 'P-00001' },
      provider: { id: 'u1', first_name: 'Dina', last_name: 'Doctor' },
      progress: { completed: 1, total: 2 },
      created_at: '2026-01-01T00:00:00.000Z', presented_at: null, accepted_at: null, completed_at: null, cancelled_at: null, amends_plan_id: null,
      total_estimated: '350.00', total_discount: '0.00', total_final: '350.00',
      ...over,
    });

    it('shows the active plans first and the closed ones collapsed, with a link to all of them', async () => {
      const user = userEvent.setup();
      vi.mocked(treatmentPlansApi.listForPatient).mockResolvedValue({
        items: [planSummary({ id: 'closed1', status: 'completed', title: 'Old plan' }), planSummary({ id: 'active1', status: 'in_progress', title: 'Active plan' })],
        total: 2, skip: 0, take: 20,
      });
      renderHub({ route: '/patients/p1?tab=plans' });
      expect(await screen.findByText(/Active plan/)).toBeInTheDocument();
      expect(screen.queryByText(/Old plan/)).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Show completed\/cancelled/ }));
      expect(await screen.findByText(/Old plan/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'View all plans' }));
      expect(await screen.findByText('target /treatment-plans?patient_id=p1')).toBeInTheDocument();
    });

    it('is not offered without treatment_plans:read', async () => {
      renderHub({ route: '/patients/p1?tab=plans', user: adminUser });
      await (await findHeader()).findByText('Sara Ali');
      expect(screen.queryByRole('tab', { name: 'Plans' })).toBeNull();
      expect(selectedTab()).toBe('Overview');
      expect(treatmentPlansApi.listForPatient).not.toHaveBeenCalled();
    });
  });

  describe('Periodontal tab', () => {
    it('lists the exams with Compare enabled from two completed ones', async () => {
      vi.mocked(perioApi.list).mockResolvedValue([examRow({ id: 'x1' }), examRow({ id: 'x2', exam_date: '2026-03-01' })]);
      renderHub({ route: '/patients/p1?tab=perio' });
      const panel = await screen.findByRole('tabpanel', { name: 'Periodontal' });
      await waitFor(() => expect(within(panel).getAllByText('Completed')).toHaveLength(2));
      expect(within(panel).getByText('Periodontal charting')).toBeInTheDocument();
      expect(within(panel).getByRole('button', { name: 'Compare' })).toBeEnabled();
    });

    it('offers New exam only with perio_chart:write', async () => {
      renderHub({ route: '/patients/p1?tab=perio', user: { ...adminUser, permissions: ['patients:read', 'perio_chart:read'] } });
      await screen.findByText('No periodontal exams yet.');
      expect(screen.queryByRole('button', { name: 'New exam' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'New perio exam' })).toBeNull();
    });
  });

  describe('Documents tab', () => {
    it('shows document teeth in the chart notation (B012-6)', async () => {
      localStorage.setItem('dental.labelMode', 'fdi');
      try {
        vi.mocked(documentsApi.list).mockResolvedValue({
          items: [{
            id: 'd1', patient_id: 'p1', branch_id: 'b1', encounter_id: null, uploaded_by: 'u1', file_name: 'xray.jpg', file_size: 2048, mime_type: 'image/jpeg',
            category: 'xray', title: null, description: null, tooth_numbers: [3, 14], is_private: false, archived_at: null, archived_by: null,
            created_at: '2026-02-01T00:00:00.000Z', updated_at: '2026-02-01T00:00:00.000Z',
            uploader: { id: 'u1', first_name: 'Admin', last_name: 'User', first_name_ar: null, last_name_ar: null }, archiver: null, encounter: null, previewable: true,
          }],
          total: 1, skip: 0, take: 20,
        });
        renderHub({ route: '/patients/p1?tab=documents' });
        expect(await screen.findByText('16, 26')).toBeInTheDocument();
      } finally {
        localStorage.removeItem('dental.labelMode');
      }
    });

    it('refreshes the documents list and the timeline when a document changes in the timeline viewer (B012-7)', async () => {
      const user = userEvent.setup();
      const docItem = {
        id: 'd1', patient_id: 'p1', branch_id: 'b1', encounter_id: null, uploaded_by: 'u1', file_name: 'report.pdf', file_size: 2048, mime_type: 'application/pdf',
        category: 'lab_report' as const, title: 'Lab', description: null, tooth_numbers: [], is_private: false, archived_at: null, archived_by: null,
        created_at: '2026-02-01T00:00:00.000Z', updated_at: '2026-02-01T00:00:00.000Z',
        uploader: { id: 'u1', first_name: 'Admin', last_name: 'User', first_name_ar: null, last_name_ar: null }, archiver: null, encounter: null, previewable: true,
      };
      vi.mocked(patientsApi.timeline).mockResolvedValue({
        items: [{ id: 'd1', type: 'document', date: '2026-02-01T00:00:00.000Z', title_key: 'timeline.document', title_params: { title: 'Lab' }, status: 'lab_report', ref: { entity_type: 'document', id: 'd1' } }],
        types: ['document'], next_cursor: null,
      });
      vi.mocked(documentsApi.get).mockResolvedValue(docItem);
      vi.mocked(documentsApi.fetchFile).mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
      vi.mocked(documentsApi.archive).mockResolvedValue({ ...docItem, archived_at: '2026-02-02T00:00:00.000Z' });
      URL.createObjectURL = vi.fn(() => 'blob:x');
      URL.revokeObjectURL = vi.fn();
      renderHub({ route: '/patients/p1?tab=documents' });
      await waitFor(() => expect(documentsApi.list).toHaveBeenCalled());
      await openTab('Timeline');
      const panel = await screen.findByRole('tabpanel', { name: 'Timeline' });
      await user.click(await within(panel).findByRole('button', { name: 'Open' }));
      const listCalls = vi.mocked(documentsApi.list).mock.calls.length;
      const timelineCalls = vi.mocked(patientsApi.timeline).mock.calls.length;
      await user.click(await screen.findByRole('button', { name: 'Archive' }));
      await waitFor(() => expect(vi.mocked(documentsApi.list).mock.calls.length).toBeGreaterThan(listCalls));
      await waitFor(() => expect(vi.mocked(patientsApi.timeline).mock.calls.length).toBeGreaterThan(timelineCalls));
    });
  });

  // ---- 021 US19: the file-type chip and the coverage dialog (FR-117–FR-121) ------------------------------
  describe('file type and coverage', () => {
    it('opens the coverage dialog from the file-type chip and reloads the header after a save', async () => {
      const user = userEvent.setup();
      vi.mocked(patientsApi.summary).mockResolvedValue(summaryFor({ coverage: null }));
      vi.mocked(coverageApi.save).mockResolvedValue(coverageRow({ file_type: 'discount', discount_pct: 10 }));
      renderHub();
      await openHeaderDetails();
      await user.click(await (await findHeader()).findByRole('button', { name: 'File type: Cash' }));
      const dialog = await screen.findByRole('dialog', { name: 'File type and insurance' });
      expect(coverageApi.history).toHaveBeenCalledWith('p1');
      await user.click(await within(dialog).findByRole('radio', { name: 'Discount' }));
      await user.type(within(dialog).getByLabelText(/^Discount \(%\)/), '10');
      const summaryCalls = vi.mocked(patientsApi.summary).mock.calls.length;
      await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(vi.mocked(patientsApi.summary).mock.calls.length).toBeGreaterThan(summaryCalls));
    });

    it('opens the dialog on arrival from a bell alert (?coverage=1) and drops the flag when it closes', async () => {
      const user = userEvent.setup();
      vi.mocked(patientsApi.summary).mockResolvedValue(summaryFor({ coverage: coverageRow({ file_type: 'insurance', card_expiry: '2026-09-30', status: 'expired' }) }));
      renderHub({ route: '/patients/p1?coverage=1' });
      const dialog = await screen.findByRole('dialog', { name: 'File type and insurance' });
      await user.click(within(dialog).getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(location()).toBe('/patients/p1'));
    });
  });

  describe('Timeline tab', () => {
    it('opens an appointment item in the appointment dialog', async () => {
      const user = userEvent.setup();
      vi.mocked(patientsApi.timeline).mockResolvedValue({
        items: [{ id: 'a1', type: 'appointment', date: '2026-09-20T09:00:00.000Z', title_key: 'timeline.appointment', title_params: { number: 'APT-00001', time: '09:00', type: 'new' }, status: 'scheduled', ref: { entity_type: 'appointment', id: 'a1' } }],
        types: ['appointment'], next_cursor: null,
      });
      renderHub({ route: '/patients/p1?tab=timeline' });
      const panel = await screen.findByRole('tabpanel', { name: 'Timeline' });
      await user.click(await within(panel).findByRole('button', { name: 'Open' }));
      expect(appointmentsApi.get).toHaveBeenCalledWith('a1');
      expect(await screen.findByRole('dialog')).toHaveTextContent('APT-00001');
    });
  });
});
