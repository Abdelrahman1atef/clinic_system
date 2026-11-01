import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AnatomicalChart from '../../../components/dental/anatomical/AnatomicalChart';
import type { ChartViewProps } from '../../../components/dental/chartView';
import type { PlannedToothItem, Tooth } from '../../../api/dental';
import { DECIDUOUS_TEETH } from '../../../components/dental/teeth';
import { conditionFor, toothFor, workFor } from './fixtures';

const plan = (kind: PlannedToothItem['dental_kind']): PlannedToothItem => ({
  id: 'p1', plan_id: 'x', plan_number: 'TP-1', name: 'n', dental_kind: kind, surfaces: [], status: 'planned', scheduled_date: null,
});
const draw = (tooth: Tooth, props: Partial<ChartViewProps> = {}) =>
  render(<AnatomicalChart teeth={[tooth]} selectedToothIds={[]} onSelect={() => {}} labelMode="universal" view="both" showPlanned {...props} />).container;
const has = (c: HTMLElement, sel: string) => c.querySelector(sel) !== null;

/** Owner 2026-10-31: the chart has no inner scrollbar at normal zoom — it scales to its container (scrolling only while pinch-zoomed). */
describe('<AnatomicalChart> fits its container', () => {
  it('has no scroll wrapper and no minimum width', () => {
    const c = draw(toothFor(3));
    expect(has(c, '.overflow-x-auto, .overflow-auto, .overflow-scroll')).toBe(false);
    expect(c.querySelector('svg')?.getAttribute('class')).not.toMatch(/min-w-/);
  });
});

/** 016 FR-009–FR-012, R8 — what only the Advanced style draws. */
describe('<AnatomicalChart> drawing rules', () => {
  it('draws canal, post, implant fixture, cap, veneer and pontic', () => {
    expect(has(draw(toothFor(3, { procedures: [workFor('root_canal')] })), '[data-work="canal"]')).toBe(true);
    const post = draw(toothFor(4, { procedures: [workFor('post_core')] }));
    expect(has(post, '[data-work="canal"]') && has(post, '[data-work="post"]')).toBe(true);
    expect(has(draw(toothFor(5, { status: 'implant' })), '[data-work="implant"]')).toBe(true);
    expect(has(draw(toothFor(6, { procedures: [workFor('implant')] })), '[data-work="implant"]')).toBe(true);
    expect(has(draw(toothFor(7, { procedures: [workFor('crown')] })), '[data-work="cap"]')).toBe(true);
    expect(has(draw(toothFor(8, { procedures: [workFor('bridge_abutment')] })), '[data-work="cap"]')).toBe(true);
    expect(has(draw(toothFor(9, { procedures: [workFor('veneer')] })), '[data-work="veneer"]')).toBe(true);
    const pontic = draw(toothFor(10, { status: 'missing', procedures: [workFor('bridge_pontic')] }));
    expect(has(pontic, '[data-work="pontic"]')).toBe(true);
    expect(has(pontic, 'g[role="button"] line')).toBe(false);
  });

  it('draws one glyph per condition kind', () => {
    const glyph = (condition: Parameters<typeof conditionFor>[0]['condition']) =>
      draw(toothFor(3, { conditions: [conditionFor({ condition, surfaces: [] })] }));
    expect(glyph('periapical_lesion').querySelectorAll('[data-condition-glyph="apex"]')).toHaveLength(1);
    expect(has(glyph('abscess'), '[data-condition-glyph="apex"]')).toBe(true);
    expect(has(glyph('pulpitis'), '[data-condition-glyph="pulp"]')).toBe(true);
    expect(has(glyph('root_caries'), '[data-condition-glyph="neck"]')).toBe(true);
    expect(has(glyph('calculus'), '[data-condition-glyph="neck"]')).toBe(true);
    expect(has(glyph('resorption'), '[data-condition-glyph="root"]')).toBe(true);
    expect(has(glyph('retained_root'), '[data-condition-glyph="radix"]')).toBe(true);
  });

  it('draws a retained root together with a recorded crown', () => {
    const c = draw(toothFor(3, { conditions: [conditionFor({ condition: 'retained_root', surfaces: [] })], procedures: [workFor('crown')] }));
    expect(has(c, '[data-condition-glyph="radix"]')).toBe(true);
    expect(has(c, '[data-work="cap"]')).toBe(true);
  });

  it('moves an impacted tooth toward its root', () => {
    const c = draw(toothFor(1, { status: 'impacted' }));
    expect(c.querySelector('[data-status="impacted"]')?.getAttribute('transform')).toMatch(/translate\(0 -/);
  });

  it('draws planned crown and planned implant on a missing tooth', () => {
    expect(has(draw(toothFor(3, { planned: [plan('crown')] })), '[data-planned="cap"]')).toBe(true);
    expect(has(draw(toothFor(4, { status: 'missing', planned: [plan('implant')] })), '[data-planned="implant"]')).toBe(true);
  });

  it('lists the Advanced legend items', () => {
    const c = draw(toothFor(3));
    for (const key of ['canal', 'post', 'implant_fixture', 'apex_lesion', 'retained_root']) expect(has(c, `[data-legend="${key}"]`)).toBe(true);
  });

  it('passes the clicked top-view surface to onSelect', async () => {
    const onSelect = vi.fn();
    const c = draw(toothFor(19), { onSelect });
    await userEvent.setup().click(c.querySelector('[data-cross-surface="D"]')!);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 't19' }), false, { surface: 'D' });
  });

  it('marks deciduous teeth with their art source', () => {
    const c = render(
      <AnatomicalChart teeth={DECIDUOUS_TEETH.map((i) => toothFor(i.number))} selectedToothIds={[]} onSelect={() => {}} labelMode="fdi" />,
    ).container;
    const arts = Array.from(c.querySelectorAll('[data-primary-art]')).map((el) => el.getAttribute('data-primary-art'));
    expect(arts).toHaveLength(20);
    expect(arts.every((a) => a === 'milk' || a === 'scaled')).toBe(true);
    expect(arts).toContain('milk');
  });
});
