import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PerioGraph } from '../../../components/perio/PerioGraph';
import { PerioSummary } from '../../../components/perio/PerioSummary';
import fixture from '../../fixtures/perio-reference.json';
import { summarize, type PerioToothInput } from '../../../components/perio/metrics';
import type { PerioExamDetail, PerioSite, PerioTooth } from '../../../api/perio';

const site = (over: Partial<PerioSite>): PerioSite => ({
  probing_depth: null, gingival_margin: null, bleeding: false, suppuration: false, attachment_level: null,
  plaque: null, plaque_index: null, gingival_index: null, mpi: null, mbi: null, recession: null, ...over,
});

const tooth = (n: number, over: Partial<PerioTooth> = {}): PerioTooth => ({
  tooth_number: n, skipped: false, implant: false, implant_status: null, mobility: null, furcation: { b: null, l: null, m: null, d: null },
  phenotype: null, ktw_b: null, ktw_l: null, miller_b: null, miller_l: null,
  cej_visible_b: null, cej_visible_l: null, step_b: null, step_l: null, cairo_b: null, cairo_l: null, copied_layers: [],
  notes: null, updated_at: '2026-09-30T08:00:00.000Z', sites: {}, ...over,
});

const examWith = (over: Record<number, Partial<PerioTooth>>): PerioExamDetail => ({
  id: 'e1', exam_date: '2026-09-30', status: 'draft', exam_type: 'initial', exam_type_label: null,
  examiner: { id: 'u', name: 'D', name_ar: null }, encounter_id: null, summary: null, indices: [],
  completed_at: null, branch_id: 'b', patient_id: 'p', examiner_id: 'u', notes: null, was_completed: false, completed_by: null,
  created_at: '', updated_at: '', teeth: Array.from({ length: 32 }, (_, i) => tooth(i + 1, over[i + 1])),
});

const molar = tooth(3, {
  mobility: 2,
  furcation: { b: 2, l: null, m: null, d: null },
  sites: {
    mb: site({ probing_depth: 3, gingival_margin: 2, bleeding: true }),
    b: site({ probing_depth: 6, gingival_margin: 0, suppuration: true }),
    db: site({ probing_depth: 4, gingival_margin: 1 }),
  },
});
const lower = tooth(25, { sites: { mb: site({ probing_depth: 3, gingival_margin: 2 }), b: site({ probing_depth: 3, gingival_margin: 2 }), db: site({ probing_depth: 3, gingival_margin: 2 }) } });

const graph = (over: Record<number, Partial<PerioToothInput & PerioTooth>>) => {
  const utils = render(<PerioGraph exam={examWith(over as Record<number, Partial<PerioTooth>>)} labelMode="universal" />);
  const row = (id: string) => utils.container.querySelector(`[data-graph-row="${id}"]`) as SVGElement;
  const toothIn = (id: string, n: number) => row(id).querySelector(`[data-tooth="${n}"]`) as SVGElement;
  return { ...utils, row, toothIn };
};

const ys = (poly: Element | null) => (poly?.getAttribute('points') ?? '').split(' ').map((p) => Number(p.split(',')[1]));

describe('<PerioGraph>', () => {
  it('has four left-to-right rows of 16 columns in chart order', () => {
    const { container, row } = graph({});
    expect(screen.getByTestId('perio-graph')).toHaveAttribute('dir', 'ltr');
    expect(container.querySelectorAll('[data-graph-row]')).toHaveLength(4);
    const order = (id: string) => Array.from(row(id).querySelectorAll('[data-tooth]')).map((el) => Number(el.getAttribute('data-tooth')));
    expect(order('upper-buccal')).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    expect(order('lower-buccal')).toEqual(Array.from({ length: 16 }, (_, i) => 32 - i));
    expect(order('upper-palatal')).toHaveLength(16);
    expect(order('lower-lingual')).toHaveLength(16);
  });

  it('draws the CEJ, gingival margin and pocket lines through three sites per side', () => {
    const { toothIn } = graph({ 3: molar });
    const upper = toothIn('upper-buccal', 3);
    expect(upper.querySelector('[data-line="cej"]')).not.toBeNull();
    const gm = upper.querySelector('[data-line="gm"]');
    const pocket = upper.querySelector('[data-line="pocket"]');
    expect(ys(gm)).toHaveLength(3);
    expect(ys(pocket)).toHaveLength(3);
    // Nothing measured on the palatal side: no lines there.
    expect(toothIn('upper-palatal', 3).querySelector('[data-line="gm"]')).toBeNull();
    // Pockets run apically from the margin (up on an upper row).
    ys(pocket).forEach((y, i) => expect(y).toBeLessThan(ys(gm)[i]));
  });

  it('marks deep sites only where the depth is 5 mm or more', () => {
    const { toothIn } = graph({ 3: molar });
    const deep = Array.from(toothIn('upper-buccal', 3).querySelectorAll('[data-deep-site]')).map((el) => el.getAttribute('data-deep-site'));
    expect(deep).toEqual(['b']);
  });

  it('shows bleeding and suppuration dots, furcation grades and mobility', () => {
    const { toothIn, container } = graph({ 3: molar });
    const upper = toothIn('upper-buccal', 3);
    expect(upper.querySelector('[data-bop="mb"]')).not.toBeNull();
    expect(upper.querySelector('[data-bop="b"]')).toBeNull();
    expect(upper.querySelector('[data-sup="b"]')).not.toBeNull();
    const furcation = upper.querySelector('[data-furcation="b"]');
    expect(furcation).toHaveTextContent('2');
    expect(container.querySelector('[data-mobility="2"]')).toBeInTheDocument();
  });

  it('fades skipped teeth', () => {
    const { toothIn } = graph({ 3: { ...molar, skipped: true } });
    expect(toothIn('upper-buccal', 3)).toHaveAttribute('data-skipped');
    expect(toothIn('upper-buccal', 3).getAttribute('class')).toContain('opacity-30');
  });

  it('moves the gum line toward the root when the margin is positive, on upper and lower rows', () => {
    const { toothIn } = graph({ 3: molar, 25: lower });
    const cejY = (el: SVGElement) => Number(el.querySelector('[data-line="cej"]')?.getAttribute('y1'));
    const upper = toothIn('upper-buccal', 3);
    const upperGm = ys(upper.querySelector('[data-line="gm"]'));
    expect(upperGm[0]).toBeLessThan(cejY(upper)); // mb has margin +2 -> up, toward the roots
    const under = toothIn('lower-buccal', 25);
    ys(under.querySelector('[data-line="gm"]')).forEach((y) => expect(y).toBeGreaterThan(cejY(under))); // roots point down
  });
});

describe('<PerioSummary>', () => {
  const summary = summarize(fixture.exam_a as PerioToothInput[]);

  it('shows the P6 figures', () => {
    render(<PerioSummary summary={summary} />);
    expect(screen.getByText('33.3%')).toBeInTheDocument();
    expect(screen.getByText('4.1 mm')).toBeInTheDocument();
    expect(screen.getByText('4.5 mm')).toBeInTheDocument();
    const card = (label: string) => screen.getByText(label).parentElement as HTMLElement;
    expect(card('Sites ≥ 4 mm')).toHaveTextContent('6');
    expect(card('Sites ≥ 6 mm')).toHaveTextContent('2');
    expect(card('Mobile teeth')).toHaveTextContent('1');
    expect(card('Teeth with furcation')).toHaveTextContent('2');
    expect(card('Teeth measured')).toHaveTextContent('4');
    expect(screen.queryByText('Live')).not.toBeInTheDocument();
  });

  it('labels a draft summary as live and shows dashes when nothing is measured', () => {
    render(<PerioSummary summary={{ ...fixture.summary_empty, live: true }} />);
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(3);
  });
});
