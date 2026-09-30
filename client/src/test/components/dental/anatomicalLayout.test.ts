import { describe, it, expect } from 'vitest';
import { layoutChart, quadrantTransformFor, SIGNS } from '../../../components/dental/anatomical/layout';
import { crossZones } from '../../../components/dental/anatomical/zones';
import { DECIDUOUS_TEETH, columnOf, readingOrderOf } from '../../../components/dental/teeth';
import { adultTeeth, toothFor } from './fixtures';

const child = () => DECIDUOUS_TEETH.map((info) => toothFor(info.number));
const mixed = () => [...adultTeeth(), ...child()];

/** 016 R4, R5 — the pure layout. */
describe('anatomical layout', () => {
  it('puts each FDI number in its column, deciduous teeth under their successors', () => {
    expect([18, 11, 21, 28, 48, 38].map(columnOf)).toEqual([0, 7, 8, 15, 0, 15]);
    expect([55, 53, 51, 61, 65].map(columnOf)).toEqual([3, 5, 7, 8, 12]);
    expect(columnOf(53)).toBe(columnOf(13));
  });

  it('orders an adult chart 18…28 then 48…38 with permanent bands only', () => {
    const layout = layoutChart(adultTeeth());
    expect(layout.bands).toEqual(['upper-permanent', 'lower-permanent']);
    expect(layout.columns).toEqual([0, 15]);
    const fdi = layout.placed.map((p) => p.tooth.fdi);
    expect(fdi.slice(0, 16)).toEqual([18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28]);
    expect(fdi.slice(16)).toEqual([48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38]);
    expect(readingOrderOf(adultTeeth()).map((t) => t.fdi)).toEqual(fdi);
  });

  it('flips quadrants as the Basic arch does', () => {
    expect([1, 2, 3, 4].map(quadrantTransformFor)).toEqual([undefined, 'scale(-1, 1)', 'scale(-1, -1)', 'scale(1, -1)']);
  });

  it('keeps the cross M zone on the midline side in every quadrant', () => {
    const layout = layoutChart(adultTeeth());
    const centroidX = (points: string) => {
      const xs = points.split(' ').map((p) => Number(p.split(',')[0]));
      return xs.reduce((a, b) => a + b, 0) / xs.length;
    };
    const m = centroidX(crossZones(false).M!);
    expect(m).toBeGreaterThan(0);
    const midlineX = layout.placed.find((p) => p.tooth.fdi === 11)!.x + 22;
    for (const fdi of [11, 21, 31, 41]) {
      const placed = layout.placed.find((p) => p.tooth.fdi === fdi)!;
      const x = placed.x + SIGNS[placed.quadrant].sx * m;
      expect(Math.abs(x - midlineX)).toBeLessThan(Math.abs(placed.x - midlineX));
    }
  });

  it('adds deciduous bands in order and crops a child chart to columns 3–12', () => {
    expect(layoutChart(mixed()).bands).toEqual(['upper-permanent', 'upper-deciduous', 'lower-deciduous', 'lower-permanent']);
    const kids = layoutChart(child());
    expect(kids.bands).toEqual(['upper-deciduous', 'lower-deciduous']);
    expect(kids.columns).toEqual([3, 12]);
    expect(kids.width).toBeLessThan(layoutChart(adultTeeth()).width);
  });

  it('places a deciduous tooth in its successor column and flags milk art', () => {
    const layout = layoutChart(mixed());
    const at = (fdi: number) => layout.placed.find((p) => p.tooth.fdi === fdi)!;
    expect(at(53).x).toBe(at(13).x);
    expect(at(51).primaryArt).toBe(true);
    expect(at(55).template).toBe('15');
  });
});
