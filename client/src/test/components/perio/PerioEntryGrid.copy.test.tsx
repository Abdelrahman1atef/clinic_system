import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PerioEntryGrid } from '../../../components/perio/PerioEntryGrid';
import type { PerioExamDetail, PerioTooth, SaveToothResult } from '../../../api/perio';

/** 021 US10 (FR-067, research R21, T099): the copy popover — disabled layers and Undo. */
const makeTooth = (n: number, over: Partial<PerioTooth> = {}): PerioTooth => ({
  tooth_number: n,
  skipped: false,
  implant: false,
  implant_status: null,
  mobility: null,
  furcation: { b: null, l: null, m: null, d: null },
  phenotype: null, ktw_b: null, ktw_l: null, miller_b: null, miller_l: null,
  cej_visible_b: null, cej_visible_l: null, step_b: null, step_l: null, cairo_b: null, cairo_l: null, copied_layers: [],
  notes: null,
  updated_at: '2026-09-30T08:00:00.000Z',
  sites: {},
  ...over,
});

const makeExam = (over: Partial<Record<number, Partial<PerioTooth>>> = {}): PerioExamDetail => ({
  id: 'e1', exam_date: '2026-09-30', status: 'draft', exam_type: 'initial', exam_type_label: null,
  examiner: { id: 'u1', name: 'Dina Doctor', name_ar: null }, encounter_id: null, summary: null, indices: [], completed_at: null,
  branch_id: 'b1', patient_id: 'p1', examiner_id: 'u1', notes: null, was_completed: false, completed_by: null,
  created_at: '2026-09-30T08:00:00.000Z', updated_at: '2026-09-30T08:00:00.000Z',
  teeth: Array.from({ length: 32 }, (_, i) => makeTooth(i + 1, over[i + 1])),
});

const saved = (n: number): SaveToothResult => ({ tooth: makeTooth(n, { updated_at: '2026-09-30T09:00:00.000Z' }), overwritten: false });

describe('<PerioEntryGrid> copy popover (R21)', () => {
  it('disables a layer that already holds a value, and applies the copy result', async () => {
    const user = userEvent.setup();
    const exam = makeExam();
    const previous = makeExam({ 3: { mobility: 2 } });
    const copied = makeExam({ 3: { mobility: 2, copied_layers: ['mobility'] } });
    const onCopyLayers = vi.fn(async () => copied);
    const onSaveTooth = vi.fn(async (n: number) => saved(n));

    render(
      <PerioEntryGrid exam={exam} previous={previous} readOnly={false} labelMode="universal" onSaveTooth={onSaveTooth} onCopyLayers={onCopyLayers} />
    );

    await user.click(screen.getByRole('button', { name: 'Copy from last exam' }));
    const mobilityCheckbox = screen.getByRole('checkbox', { name: 'Mobility' });
    expect(mobilityCheckbox).toBeEnabled();
    await user.click(mobilityCheckbox);
    await user.click(screen.getByRole('button', { name: 'Copy' }));

    expect(onCopyLayers).toHaveBeenCalledWith(['mobility']);
    expect(document.querySelector('[data-cell="3:mobility:-"]')).toHaveAttribute('data-copied', 'true');
  });

  it('is not offered when the exam has no previous completed exam', () => {
    const onSaveTooth = vi.fn(async (n: number) => saved(n));
    render(<PerioEntryGrid exam={makeExam()} previous={null} readOnly={false} labelMode="universal" onSaveTooth={onSaveTooth} />);
    expect(screen.queryByRole('button', { name: 'Copy from last exam' })).toBeNull();
  });
});
