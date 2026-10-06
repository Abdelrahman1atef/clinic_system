import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { PerioOcclusalOverview } from '../../../components/perio/PerioOcclusalOverview';
import type { PerioExamDetail, PerioTooth } from '../../../api/perio';

/** 021 US10 (FR-068, research R20, T102/T099): the quick recall view's depth-band colours and bleeding/plaque marks. */
const blankSite = () => ({
  probing_depth: null, gingival_margin: null, bleeding: false, suppuration: false, attachment_level: null,
  plaque: null, plaque_index: null, gingival_index: null, mpi: null, mbi: null, recession: null,
});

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

const makeExam = (teeth: Partial<Record<number, Partial<PerioTooth>>>): PerioExamDetail => ({
  id: 'e1', exam_date: '2026-09-30', status: 'draft', exam_type: 'initial', exam_type_label: null,
  examiner: { id: 'u1', name: 'Dina Doctor', name_ar: null }, encounter_id: null, summary: null, indices: [], completed_at: null,
  branch_id: 'b1', patient_id: 'p1', examiner_id: 'u1', notes: null, was_completed: false, completed_by: null,
  created_at: '2026-09-30T08:00:00.000Z', updated_at: '2026-09-30T08:00:00.000Z',
  teeth: Array.from({ length: 32 }, (_, i) => makeTooth(i + 1, teeth[i + 1])),
});

describe('<PerioOcclusalOverview>', () => {
  it('colours a surface by its worst depth and marks bleeding and plaque', () => {
    const exam = makeExam({
      1: { sites: { db: { ...blankSite(), probing_depth: 7, bleeding: true }, b: { ...blankSite(), probing_depth: 2 }, mb: { ...blankSite(), plaque: true } } },
    });
    const { container } = render(<PerioOcclusalOverview exam={exam} labelMode="universal" />);
    const surface = container.querySelector('[data-tooth="1"] [data-surface="B"]') as HTMLElement;
    expect(surface).toHaveAttribute('data-band', 'deep');
    expect(surface).toHaveAttribute('data-bleeding', 'true');
    expect(surface).toHaveAttribute('data-plaque', 'true');
  });

  it('reads an untouched surface as healthy and a skipped tooth as empty', () => {
    const exam = makeExam({ 2: { skipped: true } });
    const { container } = render(<PerioOcclusalOverview exam={exam} labelMode="universal" />);
    expect(container.querySelector('[data-tooth="1"] [data-surface="B"]')).toHaveAttribute('data-band', 'none');
    expect(container.querySelector('[data-tooth="2"]')).toHaveAttribute('data-skipped', 'true');
  });

  it('is a left-to-right overview', () => {
    const { getByTestId } = render(<PerioOcclusalOverview exam={makeExam({})} labelMode="universal" />);
    expect(getByTestId('perio-occlusal-overview')).toHaveAttribute('dir', 'ltr');
  });
});
