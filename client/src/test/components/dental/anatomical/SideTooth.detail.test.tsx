import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import AnatomicalChart from '../../../../components/dental/anatomical/AnatomicalChart';
import { burstPoints, lesionEllipse, pathBounds } from '../../../../components/dental/anatomical/glyphs';
import { SIDE_TEMPLATES } from '../../../../components/dental/anatomical/toothSideShapes';
import type { Tooth } from '../../../../api/dental';
import { conditionFor, toothFor, workFor } from '../fixtures';

const draw = (teeth: Tooth[]) =>
  render(<AnatomicalChart teeth={teeth} selectedToothIds={[]} onSelect={() => {}} labelMode="universal" />).container;
const toothOf = (c: HTMLElement, n: number) => c.querySelector(`g[data-tooth-number="${n}"]`) as SVGGElement;

/** 021 US5 (FR-035, MVP v1.16 *drawing additions*): the Advanced style draws the detail, root level included. */
describe('<SideTooth> condition detail (021 US5)', () => {
  it('fills each caries surface by its depth on the side view and the top view (scenario 1)', () => {
    const c = draw([toothFor(14, { conditions: [conditionFor({ surfaces: ['M', 'O'], surface_details: { M: { icdas: 2 }, O: { icdas: 5, radiographic_depth: 'D2' } } })] })]);
    const tooth = toothOf(c, 14);
    expect(tooth.querySelector('[data-surface="M"]')).toHaveAttribute('data-depth', '1');
    expect(tooth.querySelector('[data-surface="O"]')).toHaveAttribute('data-depth', '3');
    expect(tooth.querySelector('[data-cross-surface="M"]')).toHaveAttribute('data-depth', '1');
    expect(tooth.querySelector('[data-cross-surface="O"]')).toHaveAttribute('data-depth', '3');
    expect(tooth.querySelector('[data-cross-surface="M"]')!.getAttribute('class')).toContain('opacity-35');
    expect(tooth.querySelector('[data-cross-surface="O"]')!.getAttribute('class')).toContain('opacity-90');
    expect(tooth.querySelector('[data-surface="O"]')!.getAttribute('class')).toContain('opacity-90');
  });

  it('draws a condition without detail as before (FR-036)', () => {
    const c = draw([toothFor(14, { conditions: [conditionFor({ surfaces: ['O'] })] }), toothFor(19, { conditions: [conditionFor({ id: 'c2', condition: 'periapical_lesion' })] })]);
    expect(toothOf(c, 14).querySelector('[data-depth]')).toBeNull();
    expect(toothOf(c, 14).querySelector('[data-cross-surface="O"]')).toHaveAttribute('opacity', '0.75');
    expect(toothOf(c, 14).querySelector('[data-detail]')).toBeNull();
    const apex = toothOf(c, 19).querySelector('[data-condition-glyph="apex"]')!;
    expect(apex).not.toHaveAttribute('data-lesion-type');
    expect(apex.querySelector('path')).not.toBeNull();
  });

  it('rings the restoration edge of a secondary caries on both views (scenario 2)', () => {
    const c = draw([toothFor(14, { procedures: [workFor('filling', ['O'])], conditions: [conditionFor({ surfaces: ['O'], secondary: true })] })]);
    const rings = Array.from(toothOf(c, 14).querySelectorAll('[data-detail="secondary"]'));
    expect(rings).toHaveLength(2);
    for (const ring of rings) {
      expect(ring).toHaveAttribute('data-ring-surface', 'O');
      expect(ring.getAttribute('class')).toContain('fill-none');
    }
  });

  it('draws a band at the crown margin for caries under a crown', () => {
    const c = draw([toothFor(3, { procedures: [workFor('crown')], conditions: [conditionFor({ surfaces: [], under_crown: true })] })]);
    const band = toothOf(c, 3).querySelector('[data-detail="under_crown"]')!;
    expect(band).not.toBeNull();
    // Drawn over the cap, so it shows at the crown's margin.
    const cap = toothOf(c, 3).querySelector('[data-work="cap"]')!;
    expect(cap.compareDocumentPosition(band) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('draws the lesion type at the apex: granuloma round, cyst outlined, abscess filled', () => {
    const lesion = (lesion_type: 'granuloma' | 'cyst' | 'abscess') =>
      toothOf(draw([toothFor(19, { conditions: [conditionFor({ condition: 'periapical_lesion', lesion_type })] })]), 19).querySelector('[data-condition-glyph="apex"]')!;
    const granuloma = lesion('granuloma');
    expect(granuloma).toHaveAttribute('data-lesion-type', 'granuloma');
    expect(granuloma.querySelector('ellipse')!.getAttribute('class')).toContain('fill-danger');
    const cyst = lesion('cyst');
    expect(cyst.querySelector('ellipse')!.getAttribute('class')).toContain('fill-none');
    expect(cyst.querySelector('ellipse')!.getAttribute('class')).toContain('stroke-danger');
    const abscess = lesion('abscess');
    expect(abscess.querySelector('polygon')!.getAttribute('class')).toContain('fill-danger');
    expect(abscess.querySelector('ellipse')).toBeNull();
  });

  it('lists the detail and lesion shapes in the Advanced legend when the chart has them', () => {
    const c = draw([
      toothFor(14, { conditions: [conditionFor({ surfaces: ['O'], surface_details: { O: { icdas: 1 } } })] }),
      toothFor(19, { conditions: [conditionFor({ id: 'c2', condition: 'periapical_lesion', lesion_type: 'cyst' })] }),
    ]);
    for (const key of ['caries_depth', 'lesion_cyst']) expect(c.querySelector(`[data-legend="${key}"]`)).not.toBeNull();
    for (const key of ['secondary_caries', 'under_crown', 'lesion_granuloma', 'lesion_abscess']) expect(c.querySelector(`[data-legend="${key}"]`)).toBeNull();
  });
});

describe('anatomical glyphs', () => {
  it('measures a path from its commands, relative ones included', () => {
    expect(pathBounds('M0,0 L10,5 h5 v-10 Z')).toEqual({ minX: 0, minY: -5, maxX: 15, maxY: 5 });
    // Curves are bounded by their control points (the reflected one of `s` included), which contain the curve.
    expect(pathBounds('M2,2c1,1 3,3 4-2s2 0 1 1')).toEqual({ minX: 2, minY: -5, maxX: 8, maxY: 5 });
  });

  it('places the lesion shape over the root tips of the drawing', () => {
    const art = SIDE_TEMPLATES['16'].permanent;
    const ellipse = lesionEllipse(art.lesion!);
    expect(ellipse.cy).toBeLessThan(art.cejY);
    expect(ellipse.cx).toBeGreaterThan(0);
    expect(ellipse.cx).toBeLessThan(art.width);
    expect(ellipse.rx).toBeGreaterThan(0);
    expect(ellipse.ry).toBeGreaterThan(0);
  });

  it('draws the abscess burst as alternating points around the lesion', () => {
    const points = burstPoints({ cx: 10, cy: 10, rx: 4, ry: 2 }).split(' ');
    expect(points).toHaveLength(16);
    expect(points[0]).toBe('14,10');
  });
});
