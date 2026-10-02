import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import PerioCompare from '../../pages/PerioCompare';
import * as perioApi from '../../api/perio';
import { renderPage } from '../render';
import { doctorUser } from '../mocks/api';
import { switchLanguage } from '../setup';
import fixture from '../fixtures/perio-reference.json';
import { examDetail, examRow } from '../components/perio/fixtures';
import type { PerioTooth } from '../../api/perio';

// 021 US4: the page reads the patient for its strip.
vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  const { stripPatient } = await import('./strip.fixtures');
  return { ...actual, get: vi.fn(async () => stripPatient()) };
});
vi.mock('../../api/perio', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/perio')>();
  return { ...actual, get: vi.fn(), list: vi.fn() };
});

/** The fixture's sparse teeth expanded to the 32 the API returns. */
const teethOf = (input: readonly unknown[]): PerioTooth[] =>
  Array.from({ length: 32 }, (_, i) => {
    const found = (input as Record<string, unknown>[]).find((t) => t.tooth_number === i + 1);
    return {
      tooth_number: i + 1, skipped: Boolean(found?.skipped), implant: false, mobility: (found?.mobility as number | null) ?? null,
      furcation: { b: null, l: null, m: null, d: null, ...((found?.furcation as object) ?? {}) }, notes: null, updated_at: '',
      sites: Object.fromEntries(Object.entries((found?.sites as Record<string, object>) ?? {}).map(([k, v]) => [k, { attachment_level: null, ...v }])),
    } as PerioTooth;
  });

const rows = [
  examRow({ id: 'x2', exam_date: '2026-09-01', completed_at: '2026-09-01T10:00:00.000Z' }),
  examRow({ id: 'x1', exam_date: '2026-03-01', completed_at: '2026-03-01T10:00:00.000Z' }),
  examRow({ id: 'x0', exam_date: '2025-10-01', completed_at: '2025-10-01T10:00:00.000Z' }),
  examRow({ id: 'd1', exam_date: '2026-09-30', status: 'draft', completed_at: null }),
];

const renderCompare = (route = '/patients/p1/perio/compare') =>
  renderPage(<PerioCompare />, { route, path: '/patients/:patientId/perio/compare', user: doctorUser });

describe('<PerioCompare>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(perioApi.list).mockReset().mockResolvedValue(rows);
    vi.mocked(perioApi.get).mockReset().mockImplementation(async (id: string) => ({
      ...examDetail({ id, status: 'completed', exam_date: id === 'x2' ? '2026-09-01' : '2026-03-01' }),
      teeth: teethOf(id === 'x2' ? fixture.exam_b : fixture.exam_a),
    }));
  });

  it('defaults to the two latest completed exams, earlier as A', async () => {
    renderCompare();
    await waitFor(() => expect(perioApi.get).toHaveBeenCalledTimes(2));
    const ids = vi.mocked(perioApi.get).mock.calls.map((c) => c[0]).sort();
    expect(ids).toEqual(['x1', 'x2']);
    expect(screen.getByLabelText('Earlier exam')).toHaveValue('x1');
    expect(screen.getByLabelText('Later exam')).toHaveValue('x2');
    // The draft is never offered.
    expect(screen.getByLabelText('Earlier exam').querySelectorAll('option')).toHaveLength(3);
  });

  it('flags only changes of 2 mm or more and shows the deltas', async () => {
    renderCompare();
    await screen.findByTestId('perio-compare-grid');
    await waitFor(() => expect(document.querySelectorAll('[data-flag]').length).toBeGreaterThan(0));
    const flagged = (tooth: number, site: string) => document.querySelector(`[data-tooth="${tooth}"][data-site="${site}"]`)?.getAttribute('data-flag');
    expect(flagged(3, 'db')).toBe('better'); // 5 -> 2
    expect(flagged(3, 'l')).toBe('worse'); // 3 -> 5
    expect(flagged(8, 'b')).toBe('worse'); // 2 -> 4
    expect(flagged(19, 'mb')).toBe('better'); // 12 -> 10 (exactly 2)
    expect(flagged(3, 'mb')).toBeNull(); // 4 -> 3: a 1 mm change
    expect(document.querySelector('[data-tooth="3"][data-site="db"]')).toHaveTextContent('-3');
    expect(document.querySelector('[data-tooth="3"][data-site="l"]')).toHaveTextContent('+2');
    // Skipped in A (tooth 9): not compared.
    expect(document.querySelector('[data-tooth="9"][data-site="mb"]')).toHaveTextContent('');
  });

  it('shows the summary deltas from the fixture', async () => {
    renderCompare();
    const deltas = await screen.findByTestId('perio-summary-delta');
    await waitFor(() => expect(deltas).toHaveTextContent('-6.6%'));
    expect(deltas).toHaveTextContent('-0.2');
    expect(deltas).toHaveTextContent('-0.4');
    expect(deltas).toHaveTextContent('+1');
  });

  it('shows closed pockets and sites needing treatment (P22)', async () => {
    renderCompare();
    const closed = await screen.findByTestId('perio-closed-pockets');
    expect(closed).toHaveTextContent('Closed pockets');
    const needs = screen.getByTestId('perio-needs-treatment');
    expect(needs).toHaveTextContent('Sites needing treatment');
    // 19/mb (10mm) ranks before 3/ml (6mm) and 8/b (4mm with bleeding).
    const text = needs.textContent ?? '';
    expect(text.indexOf('10')).toBeLessThan(text.indexOf('4'));
  });

  it('asks for two completed exams when there are fewer', async () => {
    vi.mocked(perioApi.list).mockResolvedValue([rows[0], rows[3]]);
    renderCompare();
    expect(await screen.findByText('Complete at least two exams to compare them.')).toBeInTheDocument();
  });

  it('takes the two exams from the query string', async () => {
    renderCompare('/patients/p1/perio/compare?a=x0&b=x2');
    await waitFor(() => expect(perioApi.get).toHaveBeenCalledWith('x0'));
    expect(perioApi.get).toHaveBeenCalledWith('x2');
    expect(screen.getByLabelText('Earlier exam')).toHaveValue('x0');
  });
});
