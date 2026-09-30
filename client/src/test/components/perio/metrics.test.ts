import { describe, it, expect } from 'vitest';
import fixture from '../../fixtures/perio-reference.json';
import {
  BUCCAL, LINGUAL, PROBING_ORDER, SITE_CODES, attachmentLevel, compareExams, furcationEntrances, summarize,
  type PerioToothInput,
} from '../../../components/perio/metrics';

const a = fixture.exam_a as PerioToothInput[];
const b = fixture.exam_b as PerioToothInput[];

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
