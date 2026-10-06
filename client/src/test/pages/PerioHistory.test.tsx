import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, act } from '@testing-library/react';
import PerioHistory from '../../pages/PerioHistory';
import * as perioApi from '../../api/perio';
import { renderPage } from '../render';
import { doctorUser } from '../mocks/api';
import { switchLanguage } from '../setup';
import type { PerioHistoryExam } from '../../api/perio';

// 021 US4: the page reads the patient for its strip.
vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  const { stripPatient } = await import('./strip.fixtures');
  return { ...actual, get: vi.fn(async () => stripPatient()) };
});
vi.mock('../../api/perio', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/perio')>();
  return { ...actual, history: vi.fn() };
});

const blankSites = () => ({ pd: Array(6).fill(null) as (number | null)[], gm: Array(6).fill(null) as (number | null)[], bop: Array(6).fill(false), plaque: Array(6).fill(null) as (boolean | null)[] });

const exam = (over: Partial<PerioHistoryExam>): PerioHistoryExam => ({
  id: 'e', exam_date: '2026-01-01', exam_type: 'initial', exam_type_label: null,
  examiner: { id: 'u', name: 'Dina Doctor', name_ar: null },
  summary: { bop_pct: 10, mean_pd: 2.5, mean_cal: 2.5, sites_ge4: 1, sites_ge6: 0, mobile_teeth: 0, furcation_teeth: 0, measured_teeth: 10, measured_sites: 60, plaque_pct: null, mean_pi: null, mean_gi: null, mean_mpi: null, mean_mbi: null, recession_sites: null },
  assessment: { stage: null, grade: null, recall_interval_months: 6, next_recall_date: '2026-07-01' },
  teeth: Array.from({ length: 32 }, (_, i) => ({ tooth_number: i + 1, skipped: false, implant: false, mobility: null, sites: blankSites() })),
  ...over,
});

const renderHistory = () => renderPage(<PerioHistory />, { route: '/patients/p1/perio/history', path: '/patients/:patientId/perio/history', user: doctorUser });

describe('<PerioHistory>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows one column per completed exam with its stats', async () => {
    vi.mocked(perioApi.history).mockResolvedValue([exam({ id: 'e1', exam_date: '2026-01-01' }), exam({ id: 'e2', exam_date: '2026-07-01' })]);
    renderHistory();
    const table = await screen.findByTestId('perio-history-columns');
    expect(table).toHaveTextContent('Bleeding (BOP)');
    expect(table.querySelectorAll('[data-column]')).toHaveLength(2);
  });

  it('marks a recall on time, early or late against the previous exam\'s chosen interval (±30 days)', async () => {
    vi.mocked(perioApi.history).mockResolvedValue([
      exam({ id: 'e1', exam_date: '2026-01-01', assessment: { stage: null, grade: null, recall_interval_months: 6, next_recall_date: '2026-07-01' } }),
      // Expected 2026-07-01; actual 2026-07-01: on time.
      exam({ id: 'e2', exam_date: '2026-07-01' }),
      // Expected 2027-01-01 (6 months after e2); actual 2027-03-01: ~59 days late.
      exam({ id: 'e3', exam_date: '2027-03-01' }),
    ]);
    renderHistory();
    const table = await screen.findByTestId('perio-history-columns');
    await waitFor(() => expect(table).toHaveTextContent('On time'));
    expect(table).toHaveTextContent('Late');
  });

  it('shows the heatmap and steps the time-lapse on Play, stopping at the end without loop', async () => {
    vi.useFakeTimers();
    vi.mocked(perioApi.history).mockResolvedValue([exam({ id: 'e1', exam_date: '2026-01-01' }), exam({ id: 'e2', exam_date: '2026-02-01' })]);
    renderHistory();
    await vi.waitFor(() => expect(screen.getByTestId('perio-heatmap')).toBeInTheDocument());
    expect(screen.getByTestId('perio-timelapse-caption')).toHaveTextContent('01/02/2026');

    await act(async () => {
      screen.getByTestId('perio-timelapse-toggle').click();
    });
    expect(screen.getByTestId('perio-timelapse-toggle')).toHaveTextContent('Pause');
    await act(async () => {
      vi.advanceTimersByTime(1300);
    });
    // Already on the last exam: Play stops itself instead of looping past the end.
    expect(screen.getByTestId('perio-timelapse-toggle')).toHaveTextContent('Play');
  });

  it('loops the time-lapse back to the first exam when Loop is on', async () => {
    vi.useFakeTimers();
    vi.mocked(perioApi.history).mockResolvedValue([exam({ id: 'e1', exam_date: '2026-01-01' }), exam({ id: 'e2', exam_date: '2026-02-01' })]);
    renderHistory();
    await vi.waitFor(() => expect(screen.getByTestId('perio-heatmap')).toBeInTheDocument());

    await act(async () => {
      screen.getByTestId('perio-timelapse-loop').click();
      screen.getByTestId('perio-timelapse-toggle').click();
    });
    await act(async () => {
      vi.advanceTimersByTime(1300);
    });
    // Still playing (looped), caption back on the first exam.
    expect(screen.getByTestId('perio-timelapse-toggle')).toHaveTextContent('Pause');
    expect(screen.getByTestId('perio-timelapse-caption')).toHaveTextContent('01/01/2026');
  });

  it('shows an empty state with no completed exams', async () => {
    vi.mocked(perioApi.history).mockResolvedValue([]);
    renderHistory();
    expect(await screen.findByText('No completed exams yet.')).toBeInTheDocument();
  });
});
