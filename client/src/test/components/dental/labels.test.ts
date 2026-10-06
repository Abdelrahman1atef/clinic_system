import { describe, it, expect } from 'vitest';
import {
  LABEL_MODES, TEETH, blankTeeth, defaultChartType, siteCounterpart, surfacesFor, parseToothLabel, toothLabel, toothNameParts, toothSiteNumbers,
} from '../../../components/dental/teeth';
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

describe('parseToothLabel (013 B010-1, SC-005)', () => {
  it('round-trips every tooth in every notation (52 × 3)', () => {
    let cases = 0;
    for (const mode of LABEL_MODES) {
      for (const info of TEETH.values()) {
        expect(parseToothLabel(toothLabel(info, mode), mode)).toBe(info.number);
        cases += 1;
      }
    }
    expect(cases).toBe(156);
  });

  it('reads the same digits as a different tooth per notation', () => {
    expect(parseToothLabel('24', 'fdi')).toBe(12); // upper-left first premolar
    expect(parseToothLabel('24', 'universal')).toBe(24); // lower-left central incisor
    expect(parseToothLabel('a', 'universal')).toBe(55);
    expect(parseToothLabel('55', 'fdi')).toBe(55);
    expect(parseToothLabel(' ٢٤ ', 'fdi')).toBe(12);
  });

  it('accepts Palmer as quadrant + position or the bracket forms', () => {
    expect(parseToothLabel('UL4', 'palmer')).toBe(12);
    expect(parseToothLabel('ur e', 'palmer')).toBe(55);
    expect(parseToothLabel('ur-6', 'palmer')).toBe(3);
    expect(parseToothLabel('6┘', 'palmer')).toBe(3);
    expect(parseToothLabel('┌6', 'palmer')).toBe(19);
  });

  it('refuses what is not a tooth in that notation', () => {
    expect(parseToothLabel('19', 'fdi')).toBeNull();
    expect(parseToothLabel('F', 'fdi')).toBeNull();
    expect(parseToothLabel('33', 'universal')).toBeNull();
    expect(parseToothLabel('55', 'universal')).toBeNull();
    expect(parseToothLabel('UR9', 'palmer')).toBeNull();
    expect(parseToothLabel('URF', 'palmer')).toBeNull();
    expect(parseToothLabel('', 'fdi')).toBeNull();
  });

  it('names the tooth by quadrant and kind', () => {
    expect(toothNameParts(12)).toEqual({ quadrant: 'ul', kind: 'first_premolar', primary: false });
    expect(toothNameParts(3)).toEqual({ quadrant: 'ur', kind: 'first_molar', primary: false });
    expect(toothNameParts(55)).toEqual({ quadrant: 'ur', kind: 'second_molar', primary: true });
    expect(toothNameParts(99)).toBeNull();
  });
});

describe('defaultChartType (013 B010-3, mirrors §10 rule 2)', () => {
  it('is adult without a date of birth or from the 12th birthday', () => {
    expect(defaultChartType(null, '2026-09-27')).toBe('adult');
    expect(defaultChartType('2014-09-27', '2026-09-27')).toBe('adult');
    expect(defaultChartType('2014-09-28', '2026-09-27')).toBe('child');
    expect(defaultChartType('2021-01-01T00:00:00.000Z', '2026-09-27')).toBe('child');
  });
});

describe('blankTeeth (016 R12)', () => {
  it('builds present, condition-free teeth for a dentition', () => {
    const permanent = blankTeeth('permanent');
    expect(permanent).toHaveLength(32);
    expect(permanent[0]).toMatchObject({ id: 'blank-1', status: 'present', conditions: [], procedures: [], dental_chart_id: '' });
    expect(permanent.every((t) => t.valid_surfaces.join() === surfacesFor(t.tooth_number).join())).toBe(true);
    expect(blankTeeth('deciduous')).toHaveLength(20);
    expect(blankTeeth('mixed')).toHaveLength(52);
  });

  it('labels the lower right deciduous teeth P (81) to T (85) as the ADA does', () => {
    expect(label(81, 'universal')).toBe('P');
    expect(label(85, 'universal')).toBe('T');
  });
});

describe('siteCounterpart / toothSiteNumbers (021 tooth history, mirrors server shared/teeth.ts)', () => {
  it('pairs each primary tooth with its permanent successor', () => {
    const pairs: [number, number][] = [[55, 4], [54, 5], [53, 6], [52, 7], [51, 8], [61, 9], [65, 13], [75, 20], [71, 24], [81, 25], [85, 29]];
    for (const [primary, permanent] of pairs) {
      expect(siteCounterpart(primary)).toBe(permanent);
      expect(siteCounterpart(permanent)).toBe(primary);
      expect(toothSiteNumbers(primary)).toEqual([primary, permanent]);
      expect(toothSiteNumbers(permanent)).toEqual([permanent, primary]);
    }
  });

  it('gives a permanent molar no counterpart and a non-tooth no site', () => {
    for (const molar of [1, 2, 3, 14, 15, 16, 17, 18, 19, 30, 31, 32]) {
      expect(siteCounterpart(molar)).toBeNull();
      expect(toothSiteNumbers(molar)).toEqual([molar]);
    }
    expect(siteCounterpart(56)).toBeNull();
    expect(toothSiteNumbers(56)).toEqual([]);
  });
});
