import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import PerioExam from '../../pages/PerioExam';
import * as perioApi from '../../api/perio';
import * as providersApi from '../../api/providers';
import * as patientsApi from '../../api/patients';
import { renderPage } from '../render';
import { doctorUser } from '../mocks/api';
import { switchLanguage } from '../setup';
import { examDetail } from '../components/perio/fixtures';
import { stripPatient } from './strip.fixtures';

vi.mock('../../api/perio', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/perio')>();
  return { ...actual, get: vi.fn(), list: vi.fn() };
});
vi.mock('../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/providers')>();
  return { ...actual, list: vi.fn() };
});
vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  return { ...actual, get: vi.fn() };
});

const Where = () => {
  const location = useLocation();
  return <p>target {location.pathname}{location.search}</p>;
};

const renderExam = (route = '/patients/p1/perio/e1') =>
  renderPage(<PerioExam />, {
    route,
    path: '/patients/:patientId/perio/:examId',
    user: doctorUser,
    extraRoutes: <Route path="/patients/:id" element={<Where />} />,
  });

/** 021 US4 (FR-031, FR-032): the perio exam page shows the patient strip and goes back to the hub's Periodontal tab. */
describe('<PerioExam> — patient strip and back link', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(perioApi.get).mockReset().mockResolvedValue(examDetail());
    vi.mocked(perioApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(patientsApi.get).mockReset().mockResolvedValue(stripPatient());
  });

  it('shows the patient strip with the name (to the hub), age, gender and alerts', async () => {
    renderExam();
    const strip = within(await screen.findByTestId('patient-strip'));
    expect(patientsApi.get).toHaveBeenCalledWith('p1');
    expect(strip.getByRole('link', { name: 'Sara Ali' })).toHaveAttribute('href', '/patients/p1?tab=perio');
    expect(strip.getByText(/^\d+ years$/)).toBeInTheDocument();
    expect(strip.getByText('Female')).toBeInTheDocument();
    expect(strip.getByText('Allergies: Penicillin, Latex')).toBeInTheDocument();
    expect(strip.getByText('Chronic conditions: Diabetes')).toBeInTheDocument();
    expect(strip.getByText('Repeated no-shows')).toBeInTheDocument();
    // No intake and no appointment outside a visit.
    expect(strip.queryByText(/intake/i)).toBeNull();
  });

  it('Back to patient lands on the Periodontal tab', async () => {
    const user = userEvent.setup();
    renderExam();
    await screen.findByTestId('patient-strip');
    await user.click(screen.getByRole('button', { name: 'Back to patient' }));
    expect(await screen.findByText('target /patients/p1?tab=perio')).toBeInTheDocument();
  });

  it('Back to patient follows `from` (the Overview or the Timeline of the hub)', async () => {
    const user = userEvent.setup();
    renderExam('/patients/p1/perio/e1?from=timeline');
    await screen.findByTestId('patient-strip');
    await user.click(screen.getByRole('button', { name: 'Back to patient' }));
    expect(await screen.findByText('target /patients/p1?tab=timeline')).toBeInTheDocument();
  });

  it('still shows the exam when the patient cannot be loaded (no strip then)', async () => {
    vi.mocked(patientsApi.get).mockRejectedValue(new Error('offline'));
    renderExam();
    expect(await screen.findByRole('heading', { name: /Periodontal exam/ })).toBeInTheDocument();
    await waitFor(() => expect(patientsApi.get).toHaveBeenCalled());
    expect(screen.queryByTestId('patient-strip')).toBeNull();
  });
});
