/**
 * T106 [US11] — MVP v1.16 §10 rules P19-P20 (021 FR-071-078, research R22) as pure functions.
 * `shared/perio-assessment.ts` `assess`/`suggestRecall` against `tests/fixtures/perio-assessment-reference.json`.
 */
import fs from 'fs';
import path from 'path';
import { assess, suggestRecall, type RecallSummary, type RiskFactors } from '../../src/shared/perio-assessment';
import type { PerioToothInput } from '../../src/shared/perio';

interface CaseFixture {
  teeth: PerioToothInput[];
  options: {
    ageYears?: number;
    boneLossPct?: number;
    teethLostPerio?: number;
    risk?: RiskFactors;
  };
  expected: {
    diagnosis: string | null;
    stage?: string | null;
    extent?: string | null;
    grade: string | null;
    recall_interval_months?: number;
    missing: string[];
  };
}

interface RecallFixture {
  name: string;
  summary: RecallSummary;
  risk: RiskFactors;
  maxFurcation: number;
  expected: number;
}

const fixturePath = path.join(__dirname, '..', 'fixtures', 'perio-assessment-reference.json');
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf-8')) as {
  cases: Record<string, CaseFixture>;
  recall: RecallFixture[];
};

describe('shared/perio-assessment assess() — P19 classification', () => {
  for (const [name, data] of Object.entries(fixture.cases)) {
    it(name, () => {
      const result = assess(data.teeth, {
        ageYears: data.options.ageYears ?? null,
        boneLossPct: data.options.boneLossPct ?? null,
        teethLostPerio: data.options.teethLostPerio ?? null,
        risk: data.options.risk ?? {},
      });
      expect(result.diagnosis).toBe(data.expected.diagnosis);
      if (data.expected.stage !== undefined) expect(result.stage).toBe(data.expected.stage);
      if (data.expected.extent !== undefined) expect(result.extent).toBe(data.expected.extent);
      expect(result.grade).toBe(data.expected.grade);
      if (data.expected.recall_interval_months !== undefined) {
        expect(result.recall_interval_months).toBe(data.expected.recall_interval_months);
      }
      expect(result.missing).toEqual(data.expected.missing);
    });
  }
});

describe('shared/perio-assessment suggestRecall() — P20 interval table + modifiers', () => {
  for (const row of fixture.recall) {
    it(row.name, () => {
      expect(suggestRecall(row.summary, row.risk, row.maxFurcation)).toBe(row.expected);
    });
  }

  it('never suggests under 3 months', () => {
    const worst: RecallSummary = { bop_pct: 90, pct_ge4: 100, pct_ge5: 100, pct_ge6: 100 };
    const result = suggestRecall(worst, { smoking: 'ten_or_more', diabetes: 'hba1c_7_or_more' }, 4);
    expect(result).toBeGreaterThanOrEqual(3);
  });
});
