import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import TreatmentPlan from '../../pages/TreatmentPlan';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as patientsApi from '../../api/patients';
import { renderPage } from '../render';
import { doctorUser } from '../mocks/api';
import { switchLanguage } from '../setup';
import { stripPatient } from './strip.fixtures';

vi.mock('../../api/treatment-plans', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/treatment-plans')>();
  return { ...actual, get: vi.fn() };
});
vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  return { ...actual, get: vi.fn() };
});
// The plan page's dialogs read their pick lists when it mounts.
vi.mock('../../api/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/services')>();
  return { ...actual, list: vi.fn(async () => ({ items: [] })) };
});
vi.mock('../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/providers')>();
  return { ...actual, list: vi.fn(async () => []) };
});

const reader = { ...doctorUser, permissions: [...doctorUser.permissions, 'treatment_plans:read'] };

const plan = (over: Partial<treatmentPlansApi.PlanDetail> = {}): treatmentPlansApi.PlanDetail => ({
  id: 'tp1', plan_number: 'TP-00001', title: 'Full mouth plan', status: 'draft',
  patient: { id: 'p1', first_name: 'Sara', last_name: 'Ali', patient_number: 'P-00001' },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
  progress: { completed: 0, total: 0 },
  created_at: '2026-01-01T00:00:00.000Z', presented_at: null, accepted_at: null, completed_at: null, cancelled_at: null, amends_plan_id: null,
  description: null, notes: null, acknowledgment_method: null, acknowledgment_note: null, cancel_reason: null,
  encounter: null, amends: null, amended_by: null, superseded_items: [],
  total_estimated: '0.00', total_discount: '0.00', total_final: '0.00',
  phases: [],
  ...over,
});

const Where = () => {
  const location = useLocation();
  return <p>target {location.pathname}{location.search}</p>;
};

const renderPlan = (route = '/treatment-plans/tp1') =>
  renderPage(<TreatmentPlan />, {
    route,
    path: '/treatment-plans/:id',
    user: reader,
    extraRoutes: (
      <>
        <Route path="/patients/:id" element={<Where />} />
        <Route path="/treatment-plans" element={<Where />} />
        <Route path="/today" element={<Where />} />
      </>
    ),
  });

/** 021 US4 (FR-031, FR-032): the treatment plan page shows the patient strip and goes back to the hub's Plans tab. */
describe('<TreatmentPlan> — patient strip and back link', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(treatmentPlansApi.get).mockReset().mockResolvedValue(plan());
    vi.mocked(patientsApi.get).mockReset().mockResolvedValue(stripPatient());
  });

  it('shows the patient strip with the name (to the hub), age, gender and alerts', async () => {
    renderPlan();
    const strip = within(await screen.findByTestId('patient-strip'));
    expect(patientsApi.get).toHaveBeenCalledWith('p1');
    expect(strip.getByRole('link', { name: 'Sara Ali' })).toHaveAttribute('href', '/patients/p1?tab=plans');
    expect(strip.getByText(/^\d+ years$/)).toBeInTheDocument();
    expect(strip.getByText('Female')).toBeInTheDocument();
    expect(strip.getByText('Allergies: Penicillin, Latex')).toBeInTheDocument();
    expect(strip.getByText('Chronic conditions: Diabetes')).toBeInTheDocument();
  });

  it('Back to patient lands on the Plans tab', async () => {
    const user = userEvent.setup();
    renderPlan();
    await screen.findByTestId('patient-strip');
    await user.click(screen.getByRole('button', { name: 'Back to patient' }));
    expect(await screen.findByText('target /patients/p1?tab=plans')).toBeInTheDocument();
  });

  it.each([
    ['/treatment-plans/tp1?from=overview', 'Back to patient', 'target /patients/p1'],
    ['/treatment-plans/tp1?from=timeline', 'Back to patient', 'target /patients/p1?tab=timeline'],
    ['/treatment-plans/tp1?from=list', 'Back to treatment plans', 'target /treatment-plans'],
  ])('%s → %s', async (route, label, target) => {
    const user = userEvent.setup();
    renderPlan(route);
    await screen.findByTestId('patient-strip');
    await user.click(screen.getByRole('button', { name: label }));
    expect(await screen.findByText(target)).toBeInTheDocument();
  });
});
