import { describe, it, expect } from 'vitest';
import fixture from '../../fixtures/perio-reference.json';
import {
  BUCCAL, LINGUAL, PROBING_ORDER, SITE_CODES, attachmentLevel, cairoType, compareExams, furcationEntrances, indexSets, recessionOf, summarize,
  type PerioSide, type PerioToothInput,
} from '../../../components/perio/metrics';

const a = fixture.exam_a as PerioToothInput[];
const b = fixture.exam_b as PerioToothInput[];
const c = fixture.exam_c as PerioToothInput[];

describe('perio metrics mirror (parity with the server fixture)', () => {
  it('names the sites', () => {
    expect(SITE_CODES).toEqual(['mb', 'b', 'db', 'ml', 'l', 'dl']);
    expect(BUCCAL).toEqual(['mb', 'b', 'db']);
    expect(LINGUAL).toEqual(['ml', 'l', 'dl']);
  });

  it('gives furcation entrances for all 32 teeth', () => {
    for (let tooth = 1; tooth <= 32; tooth += 1) {
      const expected = [1, 2, 3, 14, 15, 16].includes(tooth) ? ['b', 'm', 'd']
        : [17, 18, 19, 30, 31, 32].includes(tooth) ? ['b', 'l']
          : [5, 12].includes(tooth) ? ['m', 'd'] : [];
      expect(furcationEntrances(tooth)).toEqual(expected);
    }
  });

  it('computes attachment level only with both values', () => {
    expect(attachmentLevel(4, 1)).toBe(5);
    expect(attachmentLevel(1, -2)).toBe(-1);
    expect(attachmentLevel(4, null)).toBeNull();
  });

  it('summarizes and compares like the fixture', () => {
    expect(summarize(a)).toEqual(fixture.summary_a);
    expect(summarize(b)).toEqual(fixture.summary_b);
    expect(summarize([])).toEqual(fixture.summary_empty);
    expect(compareExams(a, b)).toEqual(fixture.compare);
  });

  it('adds the v1.16 indices, index sets, recession and Cairo type like the fixture (P10-P12)', () => {
    expect(summarize(c)).toEqual(fixture.summary_c);
    expect(indexSets(a)).toEqual(fixture.index_sets_a);
    expect(indexSets(c)).toEqual(fixture.index_sets_c);
    for (const item of fixture.index_set_cases) expect(indexSets(item.teeth as PerioToothInput[])).toEqual(item.sets);
    for (const item of fixture.recession_cases) expect(recessionOf(item.gingival_margin)).toBe(item.recession);
    for (const item of fixture.cairo_cases) {
      const tooth = c.find((t) => t.tooth_number === item.tooth_number) as PerioToothInput;
      expect({ ...item, type: cairoType(tooth, item.side as PerioSide) }).toEqual(item);
    }
  });

  it('reads plaque on 30 of 120 assessed sites as 25 %', () => {
    const teeth: PerioToothInput[] = Array.from({ length: 20 }, (_, i) => ({
      tooth_number: i + 1,
      sites: Object.fromEntries(SITE_CODES.map((code, s) => [code, { plaque: i * 6 + s < 30 }])),
    }));
    expect(summarize(teeth).plaque_pct).toBe(25);
  });

  it('has the 192-step probing path with the same anchors as the server', () => {
    expect(PROBING_ORDER).toHaveLength(192);
    expect(PROBING_ORDER[0]).toEqual({ tooth: 1, side: 'buccal', site: 'db' });
    expect(PROBING_ORDER[23]).toEqual({ tooth: 8, side: 'buccal', site: 'mb' });
    expect(PROBING_ORDER[24]).toEqual({ tooth: 9, side: 'buccal', site: 'mb' });
    expect(PROBING_ORDER[47]).toEqual({ tooth: 16, side: 'buccal', site: 'db' });
    expect(PROBING_ORDER[48]).toEqual({ tooth: 16, side: 'lingual', site: 'dl' });
    expect(PROBING_ORDER[96]).toEqual({ tooth: 17, side: 'lingual', site: 'dl' });
    expect(PROBING_ORDER[191]).toEqual({ tooth: 17, side: 'buccal', site: 'db' });
  });
});
