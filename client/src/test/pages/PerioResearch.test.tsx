import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import PerioResearch from '../../pages/PerioResearch';
import * as perioApi from '../../api/perio';
import * as researchApi from '../../api/research';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { examRow } from '../components/perio/fixtures';
import { adminUser } from '../mocks/api';

vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  const { stripPatient } = await import('./strip.fixtures');
  return { ...actual, get: vi.fn(async () => stripPatient()) };
});
vi.mock('../../api/perio');
vi.mock('../../api/research');

const rows = [
  examRow({ id: 'x2', exam_date: '2026-09-01', status: 'completed' }),
  examRow({ id: 'x1', exam_date: '2026-03-01', status: 'completed' }),
];

const calibrationFixture = (): researchApi.Calibration => ({
  exam_a: { id: 'x2', exam_date: '2026-09-01', examiner: { id: 'u1', name: 'Doctor One' } },
  exam_b: { id: 'x1', exam_date: '2026-03-01', examiner: { id: 'u2', name: 'Doctor Two' } },
  days_apart: 184,
  warning: 'perio.calibration_exams_far_apart',
  measures: {
    probing_depth: { n: 12, icc: 0.82, bland_altman: { bias: 0.3, sd: 0.5, lower_limit: -0.7, upper_limit: 1.3 }, largest_differences: [] },
    gingival_margin: { n: 12, icc: 0.7, bland_altman: { bias: 0.1, sd: 0.4, lower_limit: -0.7, upper_limit: 0.9 }, largest_differences: [] },
    attachment_level: { n: 12, icc: 0.75, bland_altman: { bias: 0.2, sd: 0.3, lower_limit: -0.4, upper_limit: 0.8 }, largest_differences: [] },
  },
});

/** 021 US15 (FR-093-094): the calibration table and a Bland-Altman SVG plot per measure. */
describe('<PerioResearch>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(perioApi.list).mockReset().mockResolvedValue(rows);
    vi.mocked(researchApi.surfaceAreas).mockReset().mockResolvedValue({
      exam_id: 'x2', total_mm2: 5000, total_cm2: 50, lost_mm2: 500, lost_cm2: 5, lost_percent: 10, inflamed_mm2: 250, inflamed_cm2: 2.5, inflamed_percent: 5,
    });
    vi.mocked(researchApi.calibration).mockReset().mockResolvedValue(calibrationFixture());
  });

  const render = () => renderPage(<PerioResearch />, { route: '/patients/p1/perio/research', path: 'patients/:patientId/perio/research' });

  it('renders the calibration table with ICC and bias per measure', async () => {
    render();
    const table = await screen.findByTestId('calibration-table');
    expect(table).toBeInTheDocument();
    expect(screen.getByText('0.82')).toBeInTheDocument();
  });

  it('shows a far-apart warning when the exams are more than 7 days apart', async () => {
    render();
    await screen.findByTestId('calibration-table');
    expect(screen.getByText('These exams are more than 7 days apart')).toBeInTheDocument();
  });

  it('draws a Bland-Altman SVG for each measure', async () => {
    render();
    await screen.findByTestId('calibration-table');
    await waitFor(() => expect(screen.getByTestId('bland-altman-probing_depth')).toBeInTheDocument());
  });

  it('renders the surface-areas summary', async () => {
    render();
    await waitFor(() => expect(researchApi.surfaceAreas).toHaveBeenCalled());
    expect(await screen.findByText('50.00 cm²')).toBeInTheDocument();
  });
});

/** 028 T057 (§25 P33): the 3-D model is the `dental.perio.3d` sub-feature — its entry point is hidden without it. */
describe('<PerioResearch> 3-D feature', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(perioApi.list).mockReset().mockResolvedValue(rows);
    vi.mocked(researchApi.surfaceAreas).mockReset().mockResolvedValue({
      exam_id: 'x2', total_mm2: 5000, total_cm2: 50, lost_mm2: 500, lost_cm2: 5, lost_percent: 10, inflamed_mm2: 250, inflamed_cm2: 2.5, inflamed_percent: 5,
    });
    vi.mocked(researchApi.calibration).mockReset().mockResolvedValue(calibrationFixture());
  });

  const renderWith = (features: string[]) =>
    renderPage(<PerioResearch />, {
      route: '/patients/p1/perio/research',
      path: 'patients/:patientId/perio/research',
      user: { ...adminUser, features } as unknown as typeof adminUser,
    });

  it('hides the 3D model button when the plan or a switch leaves the feature out', async () => {
    renderWith(['dental.perio', 'dental.perio.research']);
    expect(await screen.findByText('50.00 cm²')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '3D model' })).toBeNull();
  });

  it('shows it when the feature is on', async () => {
    renderWith(['dental.perio', 'dental.perio.research', 'dental.perio.3d']);
    expect(await screen.findByRole('button', { name: '3D model' })).toBeInTheDocument();
  });
});
