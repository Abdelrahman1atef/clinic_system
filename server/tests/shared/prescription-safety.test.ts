import fixture from '../fixtures/prescription-safety-reference.json';
import {
  ALLERGY_GROUPS, DUPLICATE_CLASSES, SAFETY_CLASSES, evaluate, highKeys, sortWarnings, unacknowledged,
  type SafetyInput, type SafetyItem, type Warning,
} from '../../src/shared/prescription-safety';

/**
 * 053 (MVP v1.51 §28 RX9–RX10, SC-002): the safety table against its reference cases — the client mirror runs the same file
 * (`client/src/test/components/prescriptions/safety.test.ts`), so both sides warn alike.
 */
type Drugs = Record<string, Omit<SafetyItem, 'position'>>;
type ItemRef = { drug: string; position: number } & Partial<SafetyItem>;

const inputOf = (input: Record<string, unknown>): SafetyInput => {
  const drugs = fixture.drugs as unknown as Drugs;
  const items = ((input.items as ItemRef[] | undefined) ?? []).map(({ drug, ...over }) => ({ ...drugs[drug], ...over }) as SafetyItem);
  return { ...(fixture.base as unknown as SafetyInput), ...(input as Partial<SafetyInput>), items };
};

const labels = (warnings: readonly Warning[]) => warnings.map((w) => `${w.severity}|${w.key}`);

describe('prescription safety table (shared/prescription-safety)', () => {
  it.each(fixture.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(labels(evaluate(inputOf(c.input as Record<string, unknown>)))).toEqual(c.expected);
  });

  it('names the drug, the class and the patient entry a warning is about', () => {
    const [warning] = evaluate(inputOf({ allergies: ['Penicillin / البنسلين'], items: [{ drug: 'amoxicillin', position: 1 }] }));
    expect(warning).toMatchObject({ rule: 'allergy_class', item: 1, params: { drug: 'Amoxicillin', class: 'penicillin', with: 'Penicillin / البنسلين' } });
  });

  it('acknowledgement: only high keys need it, and only the missing ones are left', () => {
    const warnings = fixture.acknowledgement.warnings.map((label) => {
      const [severity, key] = label.split('|');
      return { key, severity, item: null, rule: 'interaction', params: {} } as Warning;
    });
    expect(highKeys(warnings)).toEqual(fixture.acknowledgement.high_keys);
    expect(unacknowledged(warnings, fixture.acknowledgement.acknowledged).map((w) => w.key)).toEqual(fixture.acknowledgement.unacknowledged);
    expect(unacknowledged(warnings, highKeys(warnings))).toEqual([]);
  });

  it('sorts high first, then by line, then by key, whatever order they came in', () => {
    const w = (severity: Warning['severity'], item: number | null, key: string): Warning => ({ key, severity, item, rule: 'interaction', params: {} });
    const sorted = sortWarnings([w('info', null, 'no_allergies'), w('high', 2, 'b'), w('caution', 1, 'c'), w('high', 1, 'z'), w('high', 1, 'a')]);
    expect(sorted.map((x) => x.key)).toEqual(['a', 'z', 'b', 'c', 'no_allergies']);
  });

  it('keeps its tables inside the published class list', () => {
    const classes = new Set<string>(SAFETY_CLASSES);
    for (const group of ALLERGY_GROUPS) for (const c of [...group.classes, ...(group.cross ?? [])]) expect(classes.has(c)).toBe(true);
    for (const c of DUPLICATE_CLASSES) expect(classes.has(c)).toBe(true);
    for (const drug of Object.values(fixture.drugs)) for (const c of drug.safety_classes) expect(classes.has(c)).toBe(true);
  });
});
