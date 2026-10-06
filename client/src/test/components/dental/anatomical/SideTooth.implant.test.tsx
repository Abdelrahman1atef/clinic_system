import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import AnatomicalChart from '../../../../components/dental/anatomical/AnatomicalChart';
import Odontogram from '../../../../components/dental/Odontogram';
import { implantBoneLoss } from '../../../../components/dental/anatomical/glyphs';
import { SIDE_TEMPLATES } from '../../../../components/dental/anatomical/toothSideShapes';
import type { Tooth, ToothConditionSeverity } from '../../../../api/dental';
import { conditionFor, toothFor } from '../fixtures';

const draw = (teeth: Tooth[]) =>
  render(<AnatomicalChart teeth={teeth} selectedToothIds={[]} onSelect={() => {}} labelMode="universal" />).container;
const toothOf = (c: HTMLElement, n: number) => c.querySelector(`g[data-tooth-number="${n}"]`) as SVGGElement;
const implant = (severity: ToothConditionSeverity, overrides: Partial<Parameters<typeof conditionFor>[0]> = {}) =>
  toothFor(30, { status: 'implant', conditions: [conditionFor({ condition: 'peri_implantitis', severity, tooth_record_id: 't30', ...overrides })] });

/** 021 US7 (FR-045, FR-046, MVP v1.16 *drawing additions*): implant disease and mobility in the Advanced style. */
describe('<SideTooth> implants and mobility (021 US7)', () => {
  it('draws bone loss around the fixture, deeper as peri-implantitis is more severe (scenario 1)', () => {
    const depthOf = (severity: ToothConditionSeverity) => {
      const glyph = toothOf(draw([implant(severity)]), 30).querySelector('[data-condition-glyph="bone-loss"]')!;
      expect(glyph).not.toBeNull();
      expect(glyph).toHaveAttribute('data-severity', severity);
      // One crater on each side of the fixture.
      expect(glyph.querySelectorAll('polygon')).toHaveLength(2);
      return Number(glyph.getAttribute('data-depth'));
    };
    const [mild, moderate, severe] = (['mild', 'moderate', 'severe'] as const).map(depthOf);
    expect(mild).toBeGreaterThan(0);
    expect(moderate).toBeGreaterThan(mild);
    expect(severe).toBeGreaterThan(moderate);
  });

  it('keeps bone loss within the fixture, from its neck toward its apex', () => {
    const art = SIDE_TEMPLATES['16'].permanent;
    const mild = implantBoneLoss(art, 'mild');
    const severe = implantBoneLoss(art, 'severe');
    expect(mild).not.toBeNull();
    expect(severe!.depth).toBeGreaterThan(mild!.depth);
    // Apex up: the crater's floor lies above (smaller y than) the neck line and never past the fixture's apex.
    expect(severe!.floorY).toBeLessThan(art.cejY);
    expect(severe!.floorY).toBeGreaterThan(severe!.apexY);
    expect(implantBoneLoss({ ...art, implant: undefined }, 'mild')).toBeNull();
  });

  it('tints the gum around the fixture for mucositis, and neither condition tints the crown', () => {
    const c = draw([toothFor(30, { status: 'implant', conditions: [conditionFor({ condition: 'peri_implant_mucositis', severity: 'mild', tooth_record_id: 't30' })] })]);
    const tooth = toothOf(c, 30);
    expect(tooth.querySelector('[data-condition-glyph="gum-tint"]')).not.toBeNull();
    expect(tooth.querySelector('[data-condition-glyph="bone-loss"]')).toBeNull();
    expect(tooth.querySelector('[data-surface]')).toBeNull();

    expect(toothOf(draw([implant('moderate')]), 30).querySelector('[data-surface]')).toBeNull();
  });

  it('draws nothing for treated peri-implantitis', () => {
    const tooth = toothOf(draw([implant('severe', { status: 'treated' })]), 30);
    expect(tooth.querySelector('[data-condition-glyph="bone-loss"]')).toBeNull();
  });

  it('lists bone loss and the gum tint in the Advanced legend when drawn', () => {
    const c = draw([implant('moderate'), toothFor(19, { status: 'implant', conditions: [conditionFor({ id: 'c2', condition: 'peri_implant_mucositis' })] })]);
    expect(c.querySelector('[data-legend="bone_loss"]')).not.toBeNull();
    expect(c.querySelector('[data-legend="gum_tint"]')).not.toBeNull();
    expect(draw([toothFor(30, { status: 'implant' })]).querySelector('[data-legend="bone_loss"]')).toBeNull();
  });

  it('marks the latest mobility 1–3 next to the label in both styles; 0 or none draws no mark', () => {
    const teeth = [
      toothFor(3, { mobility: 1, mobility_latest: { value: 2, source: 'perio', at: '2026-10-01T09:00:00.000Z', exam_id: 'e1', exam_date: '2026-10-01' } }),
      toothFor(14, { mobility: 0, mobility_latest: { value: 0, source: 'chart', at: '2026-10-01T09:00:00.000Z', by: null } }),
      toothFor(19),
    ];
    for (const c of [draw(teeth), render(<Odontogram teeth={teeth} selectedToothIds={[]} onSelect={() => {}} labelMode="universal" />).container]) {
      const marks = c.querySelectorAll('[data-mobility]');
      expect(marks).toHaveLength(1);
      expect(marks[0]).toHaveAttribute('data-mobility', '2');
      expect(marks[0].closest('[data-mobility-tooth]')).toHaveAttribute('data-mobility-tooth', '3');
      expect(marks[0].textContent).toContain('2');
      expect(c.querySelector('[data-legend="mobility"]')).not.toBeNull();
    }
  });
});
