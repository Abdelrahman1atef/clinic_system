import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import PerioCompare from '../../pages/PerioCompare';
import * as perioApi from '../../api/perio';
import * as patientsApi from '../../api/patients';
import { renderPage } from '../render';
import { doctorUser } from '../mocks/api';
import { switchLanguage } from '../setup';
import { examRow } from '../components/perio/fixtures';
import { stripPatient } from './strip.fixtures';

vi.mock('../../api/perio', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/perio')>();
  return { ...actual, get: vi.fn(), list: vi.fn() };
});
vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  return { ...actual, get: vi.fn() };
});

const Where = () => {
  const location = useLocation();
  return <p>target {location.pathname}{location.search}</p>;
};

const renderCompare = (route = '/patients/p1/perio/compare') =>
  renderPage(<PerioCompare />, {
    route,
    path: '/patients/:patientId/perio/compare',
    user: doctorUser,
    extraRoutes: <Route path="/patients/:id" element={<Where />} />,
  });

/** 021 US4 (FR-031, FR-032): the compare page shows the patient strip, also while it asks for a second exam. */
describe('<PerioCompare> — patient strip and back link', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(perioApi.list).mockReset().mockResolvedValue([examRow({ id: 'x1' })]);
    vi.mocked(perioApi.get).mockReset();
    vi.mocked(patientsApi.get).mockReset().mockResolvedValue(stripPatient());
  });

  it('shows the patient strip with the alerts', async () => {
    renderCompare();
    const strip = within(await screen.findByTestId('patient-strip'));
    expect(strip.getByRole('link', { name: 'Sara Ali' })).toHaveAttribute('href', '/patients/p1?tab=perio');
    expect(strip.getByText('Female')).toBeInTheDocument();
    expect(strip.getByText('Allergies: Penicillin, Latex')).toBeInTheDocument();
    expect(await screen.findByText('Complete at least two exams to compare them.')).toBeInTheDocument();
  });

  it('Back to patient lands on the Periodontal tab', async () => {
    const user = userEvent.setup();
    renderCompare();
    await screen.findByTestId('patient-strip');
    await user.click(screen.getByRole('button', { name: 'Back to patient' }));
    expect(await screen.findByText('target /patients/p1?tab=perio')).toBeInTheDocument();
  });

  it('Back to patient follows `from`', async () => {
    const user = userEvent.setup();
    renderCompare('/patients/p1/perio/compare?from=overview');
    await screen.findByTestId('patient-strip');
    await user.click(screen.getByRole('button', { name: 'Back to patient' }));
    expect(await screen.findByText('target /patients/p1')).toBeInTheDocument();
  });
});
