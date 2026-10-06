import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { PerioHeatmap } from '../../../components/perio/PerioHeatmap';
import type { PerioHistoryExam } from '../../../api/perio';

/** T115 [US12] — a heatmap row per tooth, a column per completed exam, and consecutive-bleeding marks. */
const blankSites = () => ({ pd: Array(6).fill(null), gm: Array(6).fill(null), bop: Array(6).fill(false), plaque: Array(6).fill(null) });

const examWith = (id: string, date: string, tooth3: Partial<ReturnType<typeof blankSites>> & { pd?: (number | null)[]; bop?: boolean[] }): PerioHistoryExam => ({
  id,
  exam_date: date,
  exam_type: 'initial',
  exam_type_label: null,
  examiner: { id: 'u', name: 'D', name_ar: null },
  summary: null,
  assessment: null,
  teeth: Array.from({ length: 32 }, (_, i) => ({
    tooth_number: i + 1,
    skipped: false,
    implant: false,
    mobility: null,
    sites: i + 1 === 3 ? { ...blankSites(), ...tooth3 } : blankSites(),
  })),
});

describe('<PerioHeatmap>', () => {
  it('shows one row per tooth and one column per exam, coloured by the deepest site', () => {
    const exams = [examWith('e1', '2026-01-01', { pd: [3, 2, 2, null, null, null] }), examWith('e2', '2026-06-01', { pd: [6, 2, 2, null, null, null] })];
    const { container } = render(<PerioHeatmap exams={exams} labelMode="universal" />);
    expect(container.querySelector('[data-testid="perio-heatmap"]')).toHaveAttribute('dir', 'ltr');
    const cell1 = container.querySelector('[data-cell="3-0"]');
    const cell2 = container.querySelector('[data-cell="3-1"]');
    expect(cell1).toHaveAttribute('data-band', 'none');
    expect(cell2).toHaveAttribute('data-band', 'deep');
  });

  it('marks a streak once a tooth bleeds in 2 or more consecutive exams', () => {
    const exams = [
      examWith('e1', '2026-01-01', { pd: [3, null, null, null, null, null], bop: [true, false, false, false, false, false] }),
      examWith('e2', '2026-02-01', { pd: [3, null, null, null, null, null], bop: [true, false, false, false, false, false] }),
      examWith('e3', '2026-03-01', { pd: [3, null, null, null, null, null], bop: [true, false, false, false, false, false] }),
    ];
    const { container } = render(<PerioHeatmap exams={exams} labelMode="universal" />);
    expect(container.querySelector('[data-cell="3-0"]')).not.toHaveAttribute('data-streak');
    expect(container.querySelector('[data-cell="3-1"]')).toHaveAttribute('data-streak', '2');
    expect(container.querySelector('[data-cell="3-2"]')).toHaveAttribute('data-streak', '3');
  });

  it('calls onSelect with the exam index when a cell is clicked', () => {
    const exams = [examWith('e1', '2026-01-01', {}), examWith('e2', '2026-02-01', {})];
    const onSelect = vi.fn();
    const { container } = render(<PerioHeatmap exams={exams} labelMode="universal" onSelect={onSelect} />);
    (container.querySelector('[data-cell="3-1"]') as HTMLButtonElement).click();
    expect(onSelect).toHaveBeenCalledWith(1);
  });
});
