import fs from 'fs';
import path from 'path';
import {
  BUCCAL, LINGUAL, PROBING_ORDER, SITE_CODES, attachmentLevel, compareExams, furcationEntrances, summarize,
  type PerioToothInput,
} from '../../src/shared/perio';

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/perio-reference.json'), 'utf8')) as {
  exam_a: PerioToothInput[];
  exam_b: PerioToothInput[];
  summary_a: unknown;
  summary_b: unknown;
  summary_empty: unknown;
  compare: unknown;
};

describe('shared/perio rules (spec §10 P2-P6, P9)', () => {
  it('names the six sites and their two sides', () => {
    expect(SITE_CODES).toEqual(['mb', 'b', 'db', 'ml', 'l', 'dl']);
    expect(BUCCAL).toEqual(['mb', 'b', 'db']);
    expect(LINGUAL).toEqual(['ml', 'l', 'dl']);
  });

  it('gives furcation entrances for all 32 teeth (P3)', () => {
    for (let tooth = 1; tooth <= 32; tooth += 1) {
      const expected =
        [1, 2, 3, 14, 15, 16].includes(tooth) ? ['b', 'm', 'd']
          : [17, 18, 19, 30, 31, 32].includes(tooth) ? ['b', 'l']
            : [5, 12].includes(tooth) ? ['m', 'd']
              : [];
      expect(furcationEntrances(tooth)).toEqual(expected);
    }
    expect(furcationEntrances(0)).toEqual([]);
    expect(furcationEntrances(33)).toEqual([]);
  });

  it('computes attachment level only when both values exist (P2)', () => {
    expect(attachmentLevel(4, 1)).toBe(5);
    expect(attachmentLevel(1, -2)).toBe(-1);
    expect(attachmentLevel(0, 0)).toBe(0);
    expect(attachmentLevel(4, null)).toBeNull();
    expect(attachmentLevel(null, 2)).toBeNull();
    expect(attachmentLevel(undefined, undefined)).toBeNull();
  });

  it('summarizes like the fixture (P6)', () => {
    expect(summarize(fixture.exam_a)).toEqual(fixture.summary_a);
    expect(summarize(fixture.exam_b)).toEqual(fixture.summary_b);
    expect(summarize([])).toEqual(fixture.summary_empty);
  });

  it('compares like the fixture (P9)', () => {
    expect(compareExams(fixture.exam_a, fixture.exam_b)).toEqual(fixture.compare);
  });

  it('ignores skipped teeth in the summary even when they carry values', () => {
    const skipped = fixture.exam_a.filter((t) => t.tooth_number === 9);
    expect(summarize(skipped).measured_sites).toBe(0);
    expect(summarize(skipped).mobile_teeth).toBe(0);
  });

  describe('PROBING_ORDER (P5)', () => {
    const passOf = (from: number, to: number, side: 'buccal' | 'lingual', sites: (tooth: number) => string[]) => {
      const step = from < to ? 1 : -1;
      const out: { tooth: number; side: string; site: string }[] = [];
      for (let t = from; t !== to + step; t += step) sites(t).forEach((site) => out.push({ tooth: t, side, site }));
      return out;
    };

    it('is the full four-pass path of 192 steps', () => {
      expect(PROBING_ORDER).toHaveLength(192);
      expect(new Set(PROBING_ORDER.map((s) => `${s.tooth}${s.site}`)).size).toBe(192);
    });

    it('runs upper buccal 1->16, palatal 16->1, lower lingual 17->32, lower buccal 32->17 with sites in travel direction', () => {
      const expected = [
        // upper buccal: right teeth run distal->mesial toward the midline, left teeth mesial->distal
        ...passOf(1, 16, 'buccal', (t) => (t <= 8 ? ['db', 'b', 'mb'] : ['mb', 'b', 'db'])),
        ...passOf(16, 1, 'lingual', (t) => (t >= 9 ? ['dl', 'l', 'ml'] : ['ml', 'l', 'dl'])),
        ...passOf(17, 32, 'lingual', (t) => (t <= 24 ? ['dl', 'l', 'ml'] : ['ml', 'l', 'dl'])),
        ...passOf(32, 17, 'buccal', (t) => (t >= 25 ? ['db', 'b', 'mb'] : ['mb', 'b', 'db'])),
      ];
      expect(PROBING_ORDER).toEqual(expected);
    });

    it('crosses the midline and the arch ends correctly', () => {
      expect(PROBING_ORDER[0]).toEqual({ tooth: 1, side: 'buccal', site: 'db' });
      expect(PROBING_ORDER[23]).toEqual({ tooth: 8, side: 'buccal', site: 'mb' });
      expect(PROBING_ORDER[24]).toEqual({ tooth: 9, side: 'buccal', site: 'mb' });
      expect(PROBING_ORDER[47]).toEqual({ tooth: 16, side: 'buccal', site: 'db' });
      expect(PROBING_ORDER[48]).toEqual({ tooth: 16, side: 'lingual', site: 'dl' });
      expect(PROBING_ORDER[96]).toEqual({ tooth: 17, side: 'lingual', site: 'dl' });
      expect(PROBING_ORDER[191]).toEqual({ tooth: 17, side: 'buccal', site: 'db' });
    });
  });
});
