import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import fixture from '../../fixtures/prescription-safety-reference.json';
import { evaluate, highKeys, unacknowledged, type SafetyInput, type SafetyItem, type Warning } from '../../../components/prescriptions/safety';

const SERVER_FIXTURE = path.resolve(__dirname, '../../../../../server/tests/fixtures/prescription-safety-reference.json');

type Drugs = Record<string, Omit<SafetyItem, 'position'>>;
type ItemRef = { drug: string; position: number } & Partial<SafetyItem>;

const inputOf = (input: Record<string, unknown>): SafetyInput => {
  const drugs = fixture.drugs as unknown as Drugs;
  const items = ((input.items as ItemRef[] | undefined) ?? []).map(({ drug, ...over }) => ({ ...drugs[drug], ...over }) as SafetyItem);
  return { ...(fixture.base as unknown as SafetyInput), ...(input as Partial<SafetyInput>), items };
};

/** 053 (MVP v1.51 §28 RX9–RX10, SC-002): the client mirror warns exactly as the server on the shared reference cases. */
describe('prescription safety table (client mirror)', () => {
  it.skipIf(!fs.existsSync(SERVER_FIXTURE))('keeps an identical copy of the server fixture', () => {
    expect(JSON.parse(fs.readFileSync(SERVER_FIXTURE, 'utf8'))).toEqual(fixture);
  });

  it.each(fixture.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(evaluate(inputOf(c.input as Record<string, unknown>)).map((w) => `${w.severity}|${w.key}`)).toEqual(c.expected);
  });

  it('asks an acknowledgement for the high warnings only', () => {
    const warnings = fixture.acknowledgement.warnings.map((label) => {
      const [severity, key] = label.split('|');
      return { key, severity, item: null, rule: 'interaction', params: {} } as Warning;
    });
    expect(highKeys(warnings)).toEqual(fixture.acknowledgement.high_keys);
    expect(unacknowledged(warnings, fixture.acknowledgement.acknowledged).map((w) => w.key)).toEqual(fixture.acknowledgement.unacknowledged);
  });
});
