import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import PatientProfile from '../../pages/PatientProfile';
import * as patientsApi from '../../api/patients';
import * as dentalApi from '../../api/dental';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as documentsApi from '../../api/documents';
import * as perioApi from '../../api/perio';
import { examRow } from '../components/perio/fixtures';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import { makeApiError, adminUser, doctorUser, ownerNonProvider, receptionistUser } from '../mocks/api';
import * as appointmentsApi from '../../api/appointments';
import * as encountersApi from '../../api/encounters';
import * as providersApi from '../../api/providers';
import { localToday } from '../../utils/date';
import { switchLanguage } from '../setup';

vi.mock('../../api/patients');
vi.mock('../../api/dental');
// PlanFormDialog loads the provider list on mount — keep it off the network.
vi.mock('../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/providers')>();
  return { ...actual, list: vi.fn().mockResolvedValue([]) };
});
vi.mock('../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/appointments')>();
  return { ...actual, list: vi.fn(), nextAvailable: vi.fn(), book: vi.fn(), checkIn: vi.fn() };
});
vi.mock('../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/encounters')>();
  // The upload dialog lists the patient's visits — a plain function keeps it off the network (survives resets).
  return { ...actual, create: vi.fn(), list: async () => ({ items: [], total: 0, skip: 0, take: 20 }) };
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
  return { ...actual, list: vi.fn(), get: vi.fn(), fetchFile: vi.fn(), archive: vi.fn() };
});

const BASE_PATIENT: patientsApi.Patient = {
  id: 'p1',
  patient_number: 'P-00001',
  first_name: 'Sara',
  last_name: 'Ali',
  phone: '+966500000001',
  status: 'active',
  tags: ['VIP'],
};

const BASE_TIMELINE: patientsApi.Timeline = {
  items: [
    { id: 'a1', type: 'appointment', date: '2026-09-20T09:00:00.000Z', title_key: 'timeline.appointment', title_params: { number: 'APT-1', time: '09:00', type: 'follow_up' }, status: 'scheduled' },
  ],
  total: 1,
  types: ['appointment', 'audit'],
};

const BASE_BALANCE: patientsApi.Balance = { total_billed: 0, total_paid: 0, outstanding: 0, currency: null, pending_module: 'billing' };

/** The timeline lives in a dialog opened from the quick actions. */
const openTimeline = async () => userEvent.click(await screen.findByRole('button', { name: /^(Patient Timeline|الجدول الزمني للمريض)$/ }));

describe('<PatientProfile>', () => {
  beforeEach(() => {
    vi.mocked(patientsApi.get).mockReset();
    vi.mocked(patientsApi.timeline).mockReset();
    vi.mocked(patientsApi.balance).mockReset();
    vi.mocked(patientsApi.timeline).mockResolvedValue(BASE_TIMELINE);
    vi.mocked(patientsApi.balance).mockResolvedValue(BASE_BALANCE);
    vi.mocked(dentalApi.getChart).mockReset();
    vi.mocked(dentalApi.listTeeth).mockReset();
    vi.mocked(dentalApi.initChart).mockReset();
    vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(documentsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(documentsApi.get).mockReset();
    vi.mocked(perioApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(perioApi.create).mockReset();
    vi.mocked(documentsApi.fetchFile).mockReset();
    vi.mocked(appointmentsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(encountersApi.create).mockReset();
  });

  it('renders demographics, tags and the timeline', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id' });
    await openTimeline();
    expect(await screen.findByText('Sara Ali')).toBeInTheDocument();
    expect(screen.getByText('VIP')).toBeInTheDocument();
    expect(await screen.findByText('Appointment APT-1 at 09:00 (follow_up)')).toBeInTheDocument();
  });

  describe('visit timeline title with diagnoses (017 R10)', () => {
    const visit = (params: Record<string, unknown>): patientsApi.Timeline => ({
      items: [{ id: 'e1', type: 'encounter', date: '2026-09-20T09:00:00.000Z', title_key: 'timeline.encounter', title_params: { number: 'ENC-00007', ...params }, status: 'completed', ref: { entity_type: 'encounter', id: 'e1' } }],
      total: 1,
      types: ['encounter'],
    });

    it('lists the diagnoses in the visit title', async () => {
      vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
      vi.mocked(patientsApi.timeline).mockResolvedValue(visit({ diagnoses: 'Pulpitis, Caries', diagnoses_ar: 'التهاب اللب، تسوس' }));
      renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id' });
    await openTimeline();
      expect((await screen.findAllByText(/Visit ENC-00007 . Pulpitis, Caries/))[0]).toBeInTheDocument();
    });

    it('uses the Arabic names in Arabic', async () => {
      await switchLanguage('ar');
      vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
      vi.mocked(patientsApi.timeline).mockResolvedValue(visit({ diagnoses: 'Pulpitis, Caries', diagnoses_ar: 'التهاب اللب، تسوس' }));
      renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id' });
    await openTimeline();
      expect((await screen.findAllByText(/التهاب اللب، تسوس/))[0]).toBeInTheDocument();
      await switchLanguage('en');
    });

    it('keeps the plain title for a visit without diagnoses', async () => {
      vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
      vi.mocked(patientsApi.timeline).mockResolvedValue(visit({ diagnoses: '', diagnoses_ar: '' }));
      renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id' });
    await openTimeline();
      expect((await screen.findAllByText('Visit ENC-00007'))[0]).toBeInTheDocument();
    });
  });

  it('shows the not-found message for a 404', async () => {
    vi.mocked(patientsApi.get).mockRejectedValue(makeApiError(404, 'Patient not found'));
    renderPage(<PatientProfile />, { route: '/patients/missing', path: '/patients/:id' });
    expect(await screen.findByText('Patient not found')).toBeInTheDocument();
  });

  it('shows alerts for allergies, chronic conditions and repeat no-shows', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue({
      ...BASE_PATIENT,
      allergies: ['Penicillin'],
      chronic_conditions: ['Diabetes'],
      no_show_flag: true,
    });
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id' });
    expect(await screen.findByText(/Penicillin/)).toBeInTheDocument();
    expect(screen.getByText(/Diabetes/)).toBeInTheDocument();
    expect(screen.getByText(/repeated no-shows/i)).toBeInTheDocument();
  });

  it('re-fetches the timeline filtered by type', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id' });
    await openTimeline();
    await screen.findByText('Sara Ali');
    // 014 P2 (S008-7): one click on a type chip.
    const group = await screen.findByRole('radiogroup', { name: 'Filter by type' });
    await userEvent.click(within(group).getByRole('radio', { name: 'Appointments' }));
    expect(patientsApi.timeline).toHaveBeenCalledWith('p1', { types: ['appointment'] });
    await userEvent.click(within(group).getByRole('radio', { name: 'All types' }));
    expect(patientsApi.timeline).toHaveBeenLastCalledWith('p1', {});
  });

  it('shows the dental chart empty state with an Initialise chart button for a writer', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    vi.mocked(dentalApi.getChart).mockResolvedValue(null);
    const writer = { ...adminUser, roles: ['doctor'], permissions: [...adminUser.permissions, 'dental_chart:read', 'dental_chart:write'] };
    renderPage(<ToastProvider><PatientProfile /></ToastProvider>, { route: '/patients/p1', path: '/patients/:id', user: writer });
    expect(await screen.findByText('No dental chart yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Initialise chart' })).toBeInTheDocument();
  });

  it('hides the dental section entirely for a receptionist without dental_chart:read', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    const receptionist = { ...adminUser, roles: ['receptionist'], permissions: ['patients:read', 'appointments:read'] };
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: receptionist });
    await screen.findByText('Sara Ali');
    expect(screen.queryByText('Dental Chart')).not.toBeInTheDocument();
    expect(dentalApi.getChart).not.toHaveBeenCalled();
  });

  const toothWithCondition: dentalApi.Tooth = {
    id: 't14', dental_chart_id: 'chart1', tooth_number: 14, status: 'present', notes: null, dentition: 'permanent', type: 'molar',
    universal_label: '14', fdi: 26, valid_surfaces: ['M', 'D', 'B', 'L', 'O'], procedures: [], procedure_count: 0,
    conditions: [{
      id: 'c1', tooth_record_id: 't14', encounter_id: null, condition: 'caries', surfaces: ['M', 'O'], severity: 'moderate',
      description: null, status: 'active', diagnosed_at: '2026-09-23T10:00:00.000Z', resolved_at: null, encounter: null,
    }],
  };

  const openToothPanel = async (user: typeof adminUser) => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    vi.mocked(dentalApi.getChart).mockResolvedValue({ id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '', created_at: '' });
    vi.mocked(dentalApi.listTeeth).mockResolvedValue([toothWithCondition]);
    vi.mocked(dentalApi.toothProcedures).mockResolvedValue([]);
    renderPage(<ToastProvider><PatientProfile /></ToastProvider>, { route: '/patients/p1', path: '/patients/:id', user });
    await userEvent.click(await screen.findByRole('button', { name: /^Tooth 14,/ }));
    await screen.findByText('Caries (M, O)');
  };

  it('offers Edit on each condition to a writer and opens the edit dialog', async () => {
    await openToothPanel({ ...adminUser, roles: ['doctor'], permissions: [...adminUser.permissions, 'dental_chart:read', 'dental_chart:write'] });
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(await screen.findByText('Edit condition')).toBeInTheDocument();
  });

  it('does not offer Edit to a reader', async () => {
    await openToothPanel({ ...adminUser, roles: ['assistant'], permissions: ['patients:read', 'dental_chart:read'] });
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  });

  it('shows a read-only notice with no edit controls for a reader without dental_chart:write', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    vi.mocked(dentalApi.getChart).mockResolvedValue({ id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '', created_at: '' });
    vi.mocked(dentalApi.listTeeth).mockResolvedValue([]);
    const reader = { ...adminUser, roles: ['assistant'], permissions: ['patients:read', 'dental_chart:read'] };
    renderPage(<ToastProvider><PatientProfile /></ToastProvider>, { route: '/patients/p1', path: '/patients/:id', user: reader });
    expect(await screen.findByText('You have read-only access to this dental chart.')).toBeInTheDocument();
  });

  it('shows the "New treatment plan" quick action only to a treatment_plans writer', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    const writer = { ...adminUser, permissions: [...adminUser.permissions, 'treatment_plans:read', 'treatment_plans:write'] };
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: writer });
    expect(await screen.findByText('New treatment plan')).toBeInTheDocument();
  });

  it('hides the "New treatment plan" quick action without treatment_plans:write', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: adminUser });
    await screen.findByText('Sara Ali');
    expect(screen.queryByText('New treatment plan')).not.toBeInTheDocument();
  });

  const planSummary = (over: Partial<treatmentPlansApi.PlanSummary> = {}): treatmentPlansApi.PlanSummary => ({
    id: 'tp1', plan_number: 'TP-00001', title: 'Full mouth plan', status: 'in_progress',
    patient: { id: 'p1', first_name: 'Sara', last_name: 'Ali', patient_number: 'P-00001' },
    provider: { id: 'u1', first_name: 'Dina', last_name: 'Doctor' },
    progress: { completed: 1, total: 2 },
    created_at: '2026-01-01T00:00:00.000Z', presented_at: null, accepted_at: null, completed_at: null, cancelled_at: null, amends_plan_id: null,
    total_estimated: '350.00', total_discount: '0.00', total_final: '350.00',
    ...over,
  });

  const readerWithPlans = { ...adminUser, permissions: [...adminUser.permissions, 'treatment_plans:read'] };

  it('shows the treatment plans section with active plans first and closed ones collapsed', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    vi.mocked(treatmentPlansApi.listForPatient).mockResolvedValue({
      items: [planSummary({ id: 'closed1', status: 'completed', title: 'Old plan' }), planSummary({ id: 'active1', status: 'in_progress', title: 'Active plan' })],
      total: 2, skip: 0, take: 20,
    });
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: readerWithPlans });
    expect(await screen.findByText(/Active plan/)).toBeInTheDocument();
    expect(screen.queryByText(/Old plan/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Show completed\/cancelled/ }));
    expect(await screen.findByText(/Old plan/)).toBeInTheDocument();
  });

  it('hides the treatment plans section without treatment_plans:read', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: adminUser });
    await screen.findByText('Sara Ali');
    expect(treatmentPlansApi.listForPatient).not.toHaveBeenCalled();
    expect(screen.queryByText('Treatment plans')).not.toBeInTheDocument();
  });

  it('opens the plan from a treatment_plan timeline item', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    vi.mocked(patientsApi.timeline).mockResolvedValue({
      items: [{ id: 'tp1', type: 'treatment_plan', date: '2026-09-20T09:00:00.000Z', title_key: 'timeline.treatment_plan', title_params: { number: 'TP-00001', title: 'Full mouth plan' }, status: 'draft', ref: { entity_type: 'treatment_plan', id: 'tp1' } }],
      total: 1,
      types: ['treatment_plan'],
    });
    renderPage(<PatientProfile />, {
      route: '/patients/p1',
      path: '/patients/:id',
      user: readerWithPlans,
      extraRoutes: <Route path="/treatment-plans/:id" element={<div>Plan detail page</div>} />,
    });
    await openTimeline();
    await userEvent.click(await screen.findByText('Open'));
    expect(await screen.findByText('Plan detail page')).toBeInTheDocument();
  });

  it('renders a document timeline item with its translated category badge and opens the viewer', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    vi.mocked(patientsApi.timeline).mockResolvedValue({
      items: [
        {
          id: 'd1',
          type: 'document',
          date: '2026-09-20T09:00:00.000Z',
          title_key: 'timeline.document',
          title_params: { title: 'X-ray scan' },
          status: 'xray',
          ref: { entity_type: 'document', id: 'd1' },
        },
      ],
      total: 1,
      types: ['document'],
    });
    vi.mocked(documentsApi.get).mockResolvedValue({
      id: 'd1', patient_id: 'p1', branch_id: 'b1', encounter_id: null, uploaded_by: 'u1',
      file_name: 'xray.jpg', file_size: 100, mime_type: 'image/jpeg', category: 'xray', title: 'X-ray scan',
      description: null, tooth_numbers: [], is_private: false, archived_at: null, archived_by: null,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      uploader: { id: 'u1', first_name: 'Admin', last_name: 'User', first_name_ar: null, last_name_ar: null },
      archiver: null, encounter: null, previewable: true,
    });
    vi.mocked(documentsApi.fetchFile).mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }));

    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id' });
    await openTimeline();

    await screen.findByText('Document uploaded: X-ray scan');
    expect(screen.getAllByText('X-ray').length).toBeGreaterThan(0);
    expect(screen.getByRole('radio', { name: 'Document' })).toBeInTheDocument();
    await userEvent.click(screen.getByText('Open'));
    await screen.findByText('X-ray scan');
    expect(documentsApi.get).toHaveBeenCalledWith('d1');
  });

  it('shows an icon on every medical alert (013 B008-5)', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue({ ...BASE_PATIENT, allergies: ['Penicillin'], chronic_conditions: ['Diabetes'], current_medications: ['Metformin'] });
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id' });
    for (const text of [/Penicillin/, /Diabetes/, /Metformin/]) {
      const alert = (await screen.findByText(text)).closest('[role="alert"]');
      expect(alert?.querySelector('svg')).not.toBeNull();
    }
  });

  it('offers Edit patient only to users who may update patients (013 B008-2)', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', extraRoutes: <Route path="/patients/:id/edit" element={<p>edit page</p>} /> });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit patient' }));
    expect(await screen.findByText('edit page')).toBeInTheDocument();
  });

  it('hides Edit patient from a doctor (013 B008-2)', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: doctorUser });
    await screen.findByText('Sara Ali');
    expect(screen.queryByRole('button', { name: 'Edit patient' })).toBeNull();
  });

  // ---- 013 US5 ------------------------------------------------------------------------------------
  it('shows the patient checked in to this provider today and starts the visit from it (B009-7)', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    vi.mocked(appointmentsApi.list).mockResolvedValue({
      items: [{ id: 'a1', status: 'checked_in', start_time: '10:30', provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null } } as never],
      total: 1, skip: 0, take: 20,
    });
    vi.mocked(encountersApi.create).mockResolvedValue({ id: 'e7' } as never);
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: doctorUser, extraRoutes: <Route path="/encounters/:id" element={<p>visit page</p>} /> });
    const card = await screen.findByTestId('todays-appointment');
    expect(card).toHaveTextContent('Checked in 10:30 · Dina Doctor');
    expect(appointmentsApi.list).toHaveBeenCalledWith(expect.objectContaining({ patient_id: 'p1', provider_id: 'u2', date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }));
    await userEvent.click(within(card).getByRole('button', { name: 'Start visit' }));
    expect(encountersApi.create).toHaveBeenCalledWith({ appointment_id: 'a1' });
    expect(await screen.findByText('visit page')).toBeInTheDocument();
  });

  it('offers a walk-in visit when nothing is waiting (B009-7)', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    vi.mocked(appointmentsApi.list).mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(encountersApi.create).mockResolvedValue({ id: 'e8' } as never);
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: doctorUser, extraRoutes: <Route path="/encounters/:id" element={<p>visit page</p>} /> });
    await userEvent.click(await screen.findByRole('button', { name: 'Walk-in visit' }));
    expect(screen.queryByTestId('todays-appointment')).toBeNull();
    expect(encountersApi.create).toHaveBeenCalledWith({ patient_id: 'p1' });
  });

  it('offers no visit actions to a non-provider owner (B009-6)', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: ownerNonProvider });
    await screen.findByText('Sara Ali');
    expect(screen.queryByRole('button', { name: 'Walk-in visit' })).toBeNull();
    expect(appointmentsApi.list).not.toHaveBeenCalled();
  });

  it('links to all of the patient plans (013 B011-4)', async () => {
    const planUser = { ...adminUser, permissions: [...adminUser.permissions, 'treatment_plans:read'] };
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    vi.mocked(treatmentPlansApi.listForPatient).mockResolvedValue({
      items: [{ id: 'tp1', plan_number: 'TP-00001', title: 'Plan', status: 'draft', progress: { completed: 0, total: 1 }, total_final: '100.00', created_at: '2026-01-01T00:00:00.000Z' }] as never,
      total: 1, skip: 0, take: 20,
    });
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: planUser, extraRoutes: <Route path="/treatment-plans" element={<p>plans list page</p>} /> });
    await userEvent.click(await screen.findByRole('button', { name: 'View all plans' }));
    expect(await screen.findByText('plans list page')).toBeInTheDocument();
  });

  // ---- 013 US8 ------------------------------------------------------------------------------------
  const chartWriter = { ...adminUser, roles: ['doctor'], permissions: [...adminUser.permissions, 'dental_chart:read', 'dental_chart:write'] };

  it('starts a child chart for a five-year-old, and lets the dentist choose adult (B010-3)', async () => {
    const fiveYearsAgo = `${new Date().getFullYear() - 5}-01-15`;
    vi.mocked(patientsApi.get).mockResolvedValue({ ...BASE_PATIENT, date_of_birth: `${fiveYearsAgo}T00:00:00.000Z` });
    vi.mocked(dentalApi.getChart).mockResolvedValue(null);
    vi.mocked(dentalApi.initChart).mockResolvedValue({} as never);
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: chartWriter });
    const type = await screen.findByLabelText('Chart type');
    expect(type).toHaveValue('child');
    await userEvent.selectOptions(type, 'adult');
    await userEvent.click(screen.getByRole('button', { name: 'Initialise chart' }));
    expect(dentalApi.initChart).toHaveBeenCalledWith('p1', { chart_type: 'adult' });
  });

  it('shows document teeth in the chart notation (B012-6)', async () => {
    localStorage.setItem('dental.labelMode', 'fdi');
    try {
      vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
      vi.mocked(documentsApi.list).mockResolvedValue({
        items: [{
          id: 'd1', patient_id: 'p1', branch_id: 'b1', encounter_id: null, uploaded_by: 'u1', file_name: 'xray.jpg', file_size: 2048, mime_type: 'image/jpeg',
          category: 'xray', title: null, description: null, tooth_numbers: [3, 14], is_private: false, archived_at: null, archived_by: null,
          created_at: '2026-02-01T00:00:00.000Z', updated_at: '2026-02-01T00:00:00.000Z',
          uploader: { id: 'u1', first_name: 'Admin', last_name: 'User', first_name_ar: null, last_name_ar: null }, archiver: null, encounter: null, previewable: true,
        }],
        total: 1, skip: 0, take: 20,
      });
      renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id' });
      expect(await screen.findByText('16, 26')).toBeInTheDocument();
    } finally {
      localStorage.removeItem('dental.labelMode');
    }
  });

  it('refreshes the documents list and the timeline when a document changes in the timeline viewer (B012-7)', async () => {
    const docItem = {
      id: 'd1', patient_id: 'p1', branch_id: 'b1', encounter_id: null, uploaded_by: 'u1', file_name: 'report.pdf', file_size: 2048, mime_type: 'application/pdf',
      category: 'lab_report' as const, title: 'Lab', description: null, tooth_numbers: [], is_private: false, archived_at: null, archived_by: null,
      created_at: '2026-02-01T00:00:00.000Z', updated_at: '2026-02-01T00:00:00.000Z',
      uploader: { id: 'u1', first_name: 'Admin', last_name: 'User', first_name_ar: null, last_name_ar: null }, archiver: null, encounter: null, previewable: true,
    };
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    vi.mocked(patientsApi.timeline).mockResolvedValue({
      items: [{ id: 'doc-d1', type: 'document', date: '2026-02-01T00:00:00.000Z', title_key: 'timeline.document', title_params: { title: 'Lab' }, status: 'lab_report', ref: { entity_type: 'document', id: 'd1' } }],
      total: 1, types: ['document'],
    });
    vi.mocked(documentsApi.get).mockResolvedValue(docItem);
    vi.mocked(documentsApi.fetchFile).mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
    vi.mocked(documentsApi.archive).mockResolvedValue({ ...docItem, archived_at: '2026-02-02T00:00:00.000Z' });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id' });
    await openTimeline();
    await userEvent.click(await screen.findByRole('button', { name: 'Open' }));
    const listCalls = vi.mocked(documentsApi.list).mock.calls.length;
    const timelineCalls = vi.mocked(patientsApi.timeline).mock.calls.length;
    await userEvent.click(await screen.findByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(vi.mocked(documentsApi.list).mock.calls.length).toBeGreaterThan(listCalls));
    await waitFor(() => expect(vi.mocked(patientsApi.timeline).mock.calls.length).toBeGreaterThan(timelineCalls));
  });

  // ---- 014 US1 ------------------------------------------------------------------------------------
  it('shows a section bar with only the sections the user may see (S008-9)', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: { ...adminUser, permissions: ['patients:read', 'appointments:read'] } });
    const bar = await screen.findByRole('navigation', { name: 'Profile sections' });
    expect(within(bar).getAllByRole('button').map((b) => b.textContent)).toEqual(['Overview']);
  });

  // ---- 019: periodontal section ------------------------------------------------------------------
  it('shows the Periodontal section and bar entry only with perio_chart:read', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    vi.mocked(perioApi.list).mockResolvedValue([examRow({ id: 'x1' })]);
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: adminUser });
    const bar = await screen.findByRole('navigation', { name: 'Profile sections' });
    expect(within(bar).getByRole('button', { name: 'Periodontal' })).toBeInTheDocument();
    const section = document.getElementById('perio') as HTMLElement;
    expect(within(section).getByText('Periodontal charting')).toBeInTheDocument();
    expect(await within(section).findByText('Completed')).toBeInTheDocument();
    expect(within(section).getByText('20.0%')).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Compare' })).toBeDisabled();
    cleanup();

    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: { ...adminUser, permissions: ['patients:read', 'dental_chart:read'] } });
    const bar2 = await screen.findByRole('navigation', { name: 'Profile sections' });
    expect(within(bar2).queryByRole('button', { name: 'Periodontal' })).toBeNull();
    expect(document.getElementById('perio')).toBeNull();
  });

  it('offers New exam only with perio_chart:write, and opens the new exam', async () => {
    const user = userEvent.setup();
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    vi.mocked(perioApi.create).mockResolvedValue({ id: 'nx' } as never);
    renderPage(<PatientProfile />, {
      route: '/patients/p1',
      path: '/patients/:id',
      user: { ...adminUser, is_provider: true },
      extraRoutes: <Route path="/patients/:patientId/perio/:examId" element={<p>Perio exam page</p>} />,
    });
    expect(await screen.findByText('No periodontal exams yet.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'New exam' }));
    expect(perioApi.create).toHaveBeenCalledWith('p1', {});
    expect(await screen.findByText('Perio exam page')).toBeInTheDocument();
    cleanup();

    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: { ...adminUser, permissions: ['patients:read', 'perio_chart:read'] } });
    await screen.findByText('No periodontal exams yet.');
    expect(screen.queryByRole('button', { name: 'New exam' })).toBeNull();
  });

  it('asks a non-provider (owner/admin) to name the examiner before starting an exam', async () => {
    const user = userEvent.setup();
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    vi.mocked(providersApi.list).mockResolvedValue([{ id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, email: 'd@x', specialty: null, branch_id: 'b1' } as providersApi.Provider]);
    vi.mocked(perioApi.create).mockReset().mockResolvedValue({ id: 'nx' } as never);
    renderPage(<PatientProfile />, {
      route: '/patients/p1',
      path: '/patients/:id',
      user: { ...adminUser, is_provider: false },
      extraRoutes: <Route path="/patients/:patientId/perio/:examId" element={<p>Perio exam page</p>} />,
    });
    await user.click(await screen.findByRole('button', { name: 'New exam' }));
    const dialog = await screen.findByRole('dialog');
    expect(perioApi.create).not.toHaveBeenCalled();
    await waitFor(() => expect(within(dialog).getByLabelText('Examiner')).toHaveValue('u2'));
    await user.click(within(dialog).getByRole('button', { name: 'Start exam' }));
    await waitFor(() => expect(perioApi.create).toHaveBeenCalledWith('p1', { examiner_id: 'u2' }));
    expect(await screen.findByText('Perio exam page')).toBeInTheDocument();
  });

  it('enables Compare with two completed exams', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    vi.mocked(perioApi.list).mockResolvedValue([examRow({ id: 'x1' }), examRow({ id: 'x2', exam_date: '2026-03-01' })]);
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: adminUser });
    const section = await waitFor(() => {
      const el = document.getElementById('perio') as HTMLElement;
      expect(within(el).getAllByText('Completed')).toHaveLength(2);
      return el;
    });
    expect(within(section).getByRole('button', { name: 'Compare' })).toBeEnabled();
  });

  it('jumps to a section from the bar (S008-9)', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id' });
    const bar = await screen.findByRole('navigation', { name: 'Profile sections' });
    await userEvent.click(within(bar).getByRole('button', { name: 'Documents' }));
    expect(scrollIntoView).toHaveBeenCalled();
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(document.getElementById('documents'));
    expect(within(bar).getByRole('button', { name: 'Documents' })).toHaveAttribute('aria-current', 'true');
  });

  it('keeps the billing placeholders off the first row and shows the last visit in the info card (S008-9)', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue({ ...BASE_PATIENT, last_visit_date: '2026-09-01T00:00:00.000Z' });
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id' });
    await screen.findByText('Sara Ali');
    const billed = screen.getByText('Total billed');
    const timelineHeading = screen.getByText('Patient Timeline');
    expect(timelineHeading.compareDocumentPosition(billed) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText('01/09/2026')).toBeInTheDocument();
  });

  it('opens the upload dialog with the files picked from the Upload document quick action (014 S012-1)', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id' });
    await screen.findByRole('button', { name: 'Upload document' });
    await userEvent.upload(screen.getByTestId('profile-upload-document-input'), new File(['x'], 'bitewing.jpg', { type: 'image/jpeg' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('bitewing.jpg')).toBeInTheDocument();
  });

  it('offers no Upload document without upload access', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: { ...adminUser, permissions: adminUser.permissions.filter((p) => p !== 'documents:upload') } });
    await screen.findByText('Sara Ali');
    expect(screen.queryByRole('button', { name: 'Upload document' })).toBeNull();
  });
  describe('walk-in check-in for the front desk', () => {
    const front = { ...receptionistUser, permissions: [...receptionistUser.permissions, 'appointments:update'] };
    const provider = { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, email: 'd@x', specialty: null, branch_id: 'b1' } as providersApi.Provider;

    beforeEach(() => {
      vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
      vi.mocked(providersApi.list).mockResolvedValue([provider]);
      vi.mocked(appointmentsApi.nextAvailable).mockReset();
      vi.mocked(appointmentsApi.book).mockReset().mockResolvedValue({ id: 'a9', start_time: '10:30' } as appointmentsApi.Appointment);
      vi.mocked(appointmentsApi.checkIn).mockReset().mockResolvedValue({ id: 'a9', start_time: '10:30', status: 'checked_in' } as appointmentsApi.Appointment);
    });

    it('offers it to a receptionist (no visit start) and not to a provider', async () => {
      renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: front });
      await screen.findByText('Sara Ali');
      expect(screen.getByRole('button', { name: 'Walk-in check-in' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Walk-in visit' })).toBeNull();
    });

    it('books the next free slot today as a walk-in and checks the patient in', async () => {
      const user = userEvent.setup();
      const today = localToday();
      vi.mocked(appointmentsApi.nextAvailable).mockResolvedValue({ date: today, start_time: '10:30', end_time: '11:00', duration: 30 });
      renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: front });
      await user.click(await screen.findByRole('button', { name: 'Walk-in check-in' }));
      const dialog = await screen.findByRole('dialog');
      await waitFor(() => expect(within(dialog).getByLabelText('Provider')).toHaveValue('u2'));
      await user.click(within(dialog).getByRole('button', { name: 'Check in' }));
      await waitFor(() => expect(appointmentsApi.checkIn).toHaveBeenCalledWith('a9'));
      expect(appointmentsApi.nextAvailable).toHaveBeenCalledWith({ provider_id: 'u2', from: today });
      expect(appointmentsApi.book).toHaveBeenCalledWith(expect.objectContaining({ patient_id: 'p1', provider_id: 'u2', date: today, start_time: '10:30', source: 'walk_in' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('says so when the provider has no free slot today, and books nothing', async () => {
      const user = userEvent.setup();
      vi.mocked(appointmentsApi.nextAvailable).mockResolvedValue({ date: '2099-01-01', start_time: '09:00', end_time: '09:30', duration: 30 });
      renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: front });
      await user.click(await screen.findByRole('button', { name: 'Walk-in check-in' }));
      const dialog = await screen.findByRole('dialog');
      await waitFor(() => expect(within(dialog).getByLabelText('Provider')).toHaveValue('u2'));
      await user.click(within(dialog).getByRole('button', { name: 'Check in' }));
      expect(await within(dialog).findByText('This provider has no free slot today.')).toBeInTheDocument();
      expect(appointmentsApi.book).not.toHaveBeenCalled();
    });

    it('is not offered without appointment booking rights', async () => {
      renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: { ...receptionistUser, permissions: ['patients:read', 'appointments:read'] } });
      await screen.findByText('Sara Ali');
      expect(screen.queryByRole('button', { name: 'Walk-in check-in' })).toBeNull();
    });
  });
});
