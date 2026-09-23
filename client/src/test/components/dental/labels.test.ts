import { describe, it, expect } from 'vitest';
import { TEETH, toothLabel } from '../../../components/dental/teeth';
import { inRegion, selectRegion } from '../../../components/dental/geometry';
import { adultTeeth, toothFor } from './fixtures';

const label = (n: number, mode: Parameters<typeof toothLabel>[1]) => toothLabel(TEETH.get(n)!, mode);

describe('toothLabel (FR-021, FR-026)', () => {
  it('keeps Universal and FDI labels for every tooth', () => {
    for (const info of TEETH.values()) {
      expect(toothLabel(info, 'universal')).toBe(info.universal_label);
      expect(toothLabel(info, 'fdi')).toBe(String(info.fdi));
    }
  });

  it('labels permanent teeth in Palmer notation with the quadrant bracket', () => {
    expect(label(3, 'palmer')).toBe('6┘');
    expect(label(8, 'palmer')).toBe('1┘');
    expect(label(9, 'palmer')).toBe('└1');
    expect(label(14, 'palmer')).toBe('└6');
    expect(label(19, 'palmer')).toBe('┌6');
    expect(label(30, 'palmer')).toBe('6┐');
    expect(label(1, 'palmer')).toBe('8┘');
    expect(label(32, 'palmer')).toBe('8┐');
  });

  it('labels deciduous teeth A–E per quadrant', () => {
    expect(label(51, 'palmer')).toBe('A┘');
    expect(label(55, 'palmer')).toBe('E┘');
    expect(label(65, 'palmer')).toBe('└E');
    expect(label(75, 'palmer')).toBe('┌E');
    expect(label(85, 'palmer')).toBe('E┐');
  });

  it('gives all 52 teeth a distinct Palmer label (SC-010)', () => {
    const labels = [...TEETH.values()].map((info) => toothLabel(info, 'palmer'));
    expect(labels).toHaveLength(52);
    expect(new Set(labels).size).toBe(52);
  });
});

describe('region filters (FR-028)', () => {
  it('classifies quadrants, arches and anterior/posterior for both dentitions', () => {
    expect(inRegion(16, 'ur') && inRegion(16, 'upper') && inRegion(16, 'posterior')).toBe(true);
    expect(inRegion(21, 'ul') && inRegion(21, 'anterior')).toBe(true);
    expect(inRegion(33, 'll') && inRegion(33, 'lower') && inRegion(33, 'anterior')).toBe(true);
    expect(inRegion(44, 'lr') && inRegion(44, 'posterior')).toBe(true);
    expect(inRegion(53, 'anterior') && inRegion(63, 'anterior')).toBe(true);
    expect(inRegion(54, 'posterior') && inRegion(64, 'posterior')).toBe(true);
    expect(inRegion(75, 'll') && inRegion(85, 'lr')).toBe(true);
  });

  it('selects the non-missing teeth matching every active filter', () => {
    const teeth = adultTeeth({ 7: { status: 'missing' } });
    const numberOf = (id: string) => Number(id.slice(1));
    expect(selectRegion(teeth, new Set(['upper', 'anterior'])).map(numberOf)).toEqual([6, 8, 9, 10, 11]);
    expect(selectRegion(teeth, new Set(['lower', 'anterior'])).map(numberOf)).toEqual([22, 23, 24, 25, 26, 27]);
    expect(selectRegion(teeth, new Set(['ur']))).toHaveLength(7);
    expect(selectRegion(teeth, new Set())).toEqual([]);
  });

  it('covers both dentitions on a mixed chart', () => {
    const teeth = [...adultTeeth(), toothFor(53), toothFor(54)];
    const ids = selectRegion(teeth, new Set(['ur', 'anterior']));
    expect(ids).toEqual(expect.arrayContaining(['t6', 't7', 't8', 't53']));
    expect(ids).not.toContain('t54');
  });
});
