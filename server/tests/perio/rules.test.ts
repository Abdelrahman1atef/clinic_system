import fs from 'fs';
import path from 'path';
import {
  BUCCAL, INDEX_SETS, LINGUAL, PROBING_ORDER, SITE_CODES, attachmentLevel, cairoType, compareExams, furcationEntrances, indexSets,
  recessionOf, summarize, type PerioComparison, type PerioSide, type PerioToothInput,
} from '../../src/shared/perio';

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/perio-reference.json'), 'utf8')) as {
  exam_a: PerioToothInput[];
  exam_b: PerioToothInput[];
  exam_c: PerioToothInput[];
  summary_a: unknown;
  summary_b: unknown;
  summary_c: unknown;
  summary_empty: unknown;
  index_sets_a: string[];
  index_sets_c: string[];
  index_set_cases: { teeth: PerioToothInput[]; sets: string[] }[];
  recession_cases: { gingival_margin: number | null; recession: number | null }[];
  cairo_cases: { tooth_number: number; side: PerioSide; type: string | null; why: string }[];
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
    const skippedC = fixture.exam_c.filter((t) => t.tooth_number === 9);
    expect(summarize(skippedC)).toMatchObject({ plaque_pct: null, mean_pi: null, recession_sites: null });
  });

  it('is mirrored line by line in the client, which reads the same fixture', () => {
    const client = path.join(__dirname, '../../../client/src');
    const body = (file: string) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').replace(/^\/\*\*[\s\S]*?\*\/\n/, '');
    expect(body(path.join(client, 'components/perio/metrics.ts'))).toBe(body(path.join(__dirname, '../../src/shared/perio.ts')));
    expect(JSON.parse(fs.readFileSync(path.join(client, 'test/fixtures/perio-reference.json'), 'utf8'))).toEqual(fixture);
  });

  describe('v1.16 additions (P10-P12, 021 research R18)', () => {
    it('summarizes indices and recession like the fixture (P11)', () => {
      expect(summarize(fixture.exam_c)).toEqual(fixture.summary_c);
    });

    it('reads plaque on 30 of 120 assessed sites as 25 %', () => {
      const teeth: PerioToothInput[] = Array.from({ length: 20 }, (_, i) => ({
        tooth_number: i + 1,
        sites: Object.fromEntries(SITE_CODES.map((code, s) => [code, { plaque: i * 6 + s < 30 }])),
      }));
      expect(summarize(teeth)).toMatchObject({ plaque_pct: 25, measured_sites: 0, mean_pi: null, recession_sites: null });
    });

    it('counts Mombelli indices on implants only (P13)', () => {
      const natural = fixture.exam_c.filter((t) => t.tooth_number === 19);
      expect(summarize(natural)).toMatchObject({ mean_mpi: null, mean_mbi: null });
      expect(summarize(natural.map((t) => ({ ...t, implant: true })))).toMatchObject({ mean_mpi: 3, mean_mbi: 3 });
    });

    it('lists the index sets holding a value (P10)', () => {
      expect(INDEX_SETS).toEqual(['plaque', 'pi_gi', 'implant_indices', 'recession']);
      expect(indexSets(fixture.exam_a)).toEqual(fixture.index_sets_a);
      expect(indexSets(fixture.exam_c)).toEqual(fixture.index_sets_c);
      for (const c of fixture.index_set_cases) expect(indexSets(c.teeth)).toEqual(c.sets);
    });

    it('reads recession from the gingival margin (P12)', () => {
      for (const c of fixture.recession_cases) expect(recessionOf(c.gingival_margin)).toBe(c.recession);
    });

    it.each(fixture.cairo_cases.map((c) => [`${c.tooth_number} ${c.side}: ${c.why}`, c] as const))('Cairo type of %s', (_name, c) => {
      const tooth = fixture.exam_c.find((t) => t.tooth_number === c.tooth_number)!;
      expect(cairoType(tooth, c.side)).toBe(c.type);
    });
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

  describe('v1.16 graph/history additions (P22, 021 US12 T113)', () => {
    const expectedCompare = fixture.compare as PerioComparison;

    it('classes every site improved/stable/worse the same way as flag (±2 mm)', () => {
      const result = compareExams(fixture.exam_a, fixture.exam_b);
      for (const change of result.changes) {
        expect(change.class).toBe(change.flag === 'worse' ? 'worse' : change.flag === 'better' ? 'improved' : 'stable');
      }
      expect(result).toEqual(expectedCompare);
    });

    it('counts closed pockets: >=4mm-with-bleeding or >=5mm earlier, now <=4mm without bleeding', () => {
      const result = compareExams(fixture.exam_a, fixture.exam_b);
      expect(result.closed_pockets).toEqual(expectedCompare.closed_pockets);
      // 3/ml stayed 6mm with bleeding both times: not closed even though pd is unchanged.
      expect(result.closed_pockets.some((s) => s.tooth_number === 3 && s.site === 'ml')).toBe(false);
    });

    it('ranks sites needing treatment (>=5mm, then 4mm-with-bleeding) deepest first', () => {
      const result = compareExams(fixture.exam_a, fixture.exam_b);
      expect(result.needs_treatment).toEqual(expectedCompare.needs_treatment);
      expect(result.needs_treatment.map((s) => s.pd)).toEqual([10, 6, 5, 4]);
      // A 4mm site without bleeding does not need treatment.
      expect(result.needs_treatment.some((s) => s.tooth_number === 3 && s.site === 'dl')).toBe(false);
    });
  });
});
