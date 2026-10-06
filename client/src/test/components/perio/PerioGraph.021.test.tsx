import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { PerioGraph } from '../../../components/perio/PerioGraph';
import type { PerioExamDetail, PerioSite, PerioTooth } from '../../../api/perio';

/**
 * T115 [US12] — FR-079/FR-081/FR-082: pocket fill on every measured site, implants drawn as implants, the
 * mirror layout, and the two-exam overlay with its legend.
 */
const site = (over: Partial<PerioSite>): PerioSite => ({
  probing_depth: null, gingival_margin: null, bleeding: false, suppuration: false, attachment_level: null,
  plaque: null, plaque_index: null, gingival_index: null, mpi: null, mbi: null, recession: null, ...over,
});

const tooth = (n: number, over: Partial<PerioTooth> = {}): PerioTooth => ({
  tooth_number: n, skipped: false, implant: false, implant_status: null, mobility: null, furcation: { b: null, l: null, m: null, d: null },
  phenotype: null, ktw_b: null, ktw_l: null, miller_b: null, miller_l: null,
  cej_visible_b: null, cej_visible_l: null, step_b: null, step_l: null, cairo_b: null, cairo_l: null, copied_layers: [],
  notes: null, updated_at: '2026-10-01T08:00:00.000Z', sites: {}, ...over,
});

const examWith = (over: Record<number, Partial<PerioTooth>>): PerioExamDetail => ({
  id: 'e1', exam_date: '2026-10-01', status: 'draft', exam_type: 'initial', exam_type_label: null,
  examiner: { id: 'u', name: 'D', name_ar: null }, encounter_id: null, summary: null, indices: [],
  completed_at: null, branch_id: 'b', patient_id: 'p', examiner_id: 'u', notes: null, was_completed: false, completed_by: null,
  created_at: '', updated_at: '', teeth: Array.from({ length: 32 }, (_, i) => tooth(i + 1, over[i + 1])),
});

const molar = tooth(3, {
  sites: {
    mb: site({ probing_depth: 3, gingival_margin: 1 }),
    b: site({ probing_depth: 6, gingival_margin: 0 }),
    db: site({ probing_depth: 2, gingival_margin: 0, plaque: true }),
  },
});

const implantTooth = tooth(30, { implant: true, sites: { mb: site({ probing_depth: 4, gingival_margin: 0 }) } });

describe('<PerioGraph> 021 additions (FR-079, FR-081, FR-082)', () => {
  it('fills the pocket on every measured site, not only the deep ones', () => {
    const { container } = render(<PerioGraph exam={examWith({ 3: molar })} labelMode="universal" />);
    const upper = container.querySelector('[data-graph-row="upper-buccal"] [data-tooth="3"]') as SVGElement;
    const fills = Array.from(upper.querySelectorAll('[data-pocket-fill]')).map((el) => el.getAttribute('data-pocket-fill'));
    expect(fills.sort()).toEqual(['b', 'db', 'mb']);
    // Still marks >= 5 mm separately (existing behaviour kept).
    expect(upper.querySelector('[data-deep-site="b"]')).not.toBeNull();
  });

  it('draws an implant fixture instead of the root/crown outline', () => {
    const { container } = render(<PerioGraph exam={examWith({ 30: implantTooth })} labelMode="universal" />);
    const lower = container.querySelector('[data-graph-row="lower-buccal"] [data-tooth="30"]') as SVGElement;
    expect(lower).toHaveAttribute('data-implant');
    expect(lower.querySelector('[data-implant-fixture="30"]')).not.toBeNull();
  });

  it('mirrors the arch left-right when the preference is set', () => {
    const exam = examWith({ 3: molar });
    const unmirrored = render(<PerioGraph exam={exam} labelMode="universal" />);
    const mirrored = render(<PerioGraph exam={exam} labelMode="universal" mirror />);
    // Tooth 3 sits in the first half (near the patient's right); mirroring moves its drawn x position.
    const xOf = (utils: typeof unmirrored) => {
      const g = utils.container.querySelector('[data-graph-row="upper-buccal"] [data-tooth="3"]') as SVGElement;
      return g.querySelector('[data-line="cej"]')?.getAttribute('x1');
    };
    expect(xOf(mirrored)).not.toBe(xOf(unmirrored));
  });

  it('overlays a second exam on the pocket line with a dashed comparison line', () => {
    const later = examWith({ 3: molar });
    const earlier = examWith({ 3: tooth(3, { sites: { mb: site({ probing_depth: 5, gingival_margin: 1 }), b: site({ probing_depth: 5, gingival_margin: 0 }), db: site({ probing_depth: 4, gingival_margin: 0 }) } }) });
    const { container } = render(<PerioGraph exam={later} compareWith={earlier} labelMode="universal" />);
    const upper = container.querySelector('[data-graph-row="upper-buccal"] [data-tooth="3"]') as SVGElement;
    expect(upper.querySelector('[data-line="compare-pocket"]')).not.toBeNull();
  });

  it('rings sites matching an active highlight', () => {
    const { container } = render(<PerioGraph exam={examWith({ 3: molar })} labelMode="universal" highlights={['plaque']} />);
    const upper = container.querySelector('[data-graph-row="upper-buccal"] [data-tooth="3"]') as SVGElement;
    expect(upper.querySelector('[data-highlighted="db"]')).not.toBeNull();
    expect(upper.querySelector('[data-highlighted="mb"]')).toBeNull();
  });
});
