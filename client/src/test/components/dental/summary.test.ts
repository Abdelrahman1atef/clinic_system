import { describe, it, expect } from 'vitest';
import { summarizeChart } from '../../../components/dental/summary';
import { adultTeeth, conditionFor, workFor } from './fixtures';

describe('summarizeChart — existing work (FR-038)', () => {
  it('counts teeth per drawn kind, most frequent first, with the missing-tooth rule', () => {
    const teeth = adultTeeth({
      3: { procedures: [workFor('crown'), workFor('root_canal')] },
      14: { procedures: [workFor('filling', ['M'], 'a'), workFor('filling', ['O'], 'b')] },
      19: { procedures: [workFor('crown')] },
      2: { status: 'missing', procedures: [workFor('filling', ['O'])] },
      30: { status: 'missing', procedures: [workFor('bridge_pontic')] },
      8: { procedures: [workFor('other')] },
    });
    expect(summarizeChart(teeth).by_kind).toEqual([
      { kind: 'crown', teeth: 2 },
      { kind: 'filling', teeth: 1 },
      { kind: 'root_canal', teeth: 1 },
      { kind: 'bridge_pontic', teeth: 1 },
    ]);
  });

  it('is empty for a chart without work', () => {
    expect(summarizeChart(adultTeeth()).by_kind).toEqual([]);
  });
});

describe('summarizeChart (FR-027)', () => {
  it('counts teeth by status and open findings by type (spec US6 example)', () => {
    const teeth = adultTeeth({
      1: { status: 'missing' },
      16: { status: 'missing' },
      19: { status: 'implant' },
      3: { conditions: [conditionFor({ id: 'a', condition: 'caries' })] },
      14: { conditions: [conditionFor({ id: 'b', condition: 'caries' }), conditionFor({ id: 'c', condition: 'caries', status: 'monitoring' })] },
      30: { conditions: [conditionFor({ id: 'd', condition: 'caries' })] },
    });
    const summary = summarizeChart(teeth);
    expect(summary).toMatchObject({ present: 29, missing: 2, implant: 1, impacted_unerupted: 0, teeth_with_open: 3 });
    expect(summary.by_type).toEqual([{ condition: 'caries', teeth: 3 }]);
  });

  it('ignores treated conditions and orders types by tooth count', () => {
    const teeth = adultTeeth({
      2: { status: 'impacted', conditions: [conditionFor({ id: 'a', condition: 'caries', status: 'treated' })] },
      17: { status: 'unerupted' },
      22: { conditions: [conditionFor({ id: 'b', condition: 'calculus' })] },
      23: { conditions: [conditionFor({ id: 'c', condition: 'calculus' }), conditionFor({ id: 'd', condition: 'attrition' })] },
    });
    const summary = summarizeChart(teeth);
    expect(summary.impacted_unerupted).toBe(2);
    expect(summary.teeth_with_open).toBe(2);
    expect(summary.by_type).toEqual([{ condition: 'calculus', teeth: 2 }, { condition: 'attrition', teeth: 1 }]);
  });

  it('reports no open findings for a clean chart', () => {
    expect(summarizeChart(adultTeeth()).by_type).toEqual([]);
  });
});
