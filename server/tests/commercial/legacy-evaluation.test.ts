import { PRECEDENCE_STAGES, compute, type Entitlements } from '../../src/modules/entitlement/entitlement.service';
import { DENTISTRY, SEEDED } from './frozen-plans';

/**
 * 079 WP-07 T070-01 (COMM-05): the legacy evaluation, frozen - and the per-customer comparison that has to report zero unintended differences on it.
 *
 * "The seeded plans" and their frozen answers live in `frozen-plans.ts`, because two files need them: this one, which checks the resolver still produces
 * those answers from those keys, and `catalog-freeze.test.ts`, which checks the database rows still carry those keys.
 *
 * The evaluation is pure (`compute` takes the inputs and a clock), which is why this case needs no database and can be run on its own.
 */
const NOW = new Date('2026-10-15T12:00:00Z');

const evaluate = (code: string): Entitlements =>
  compute({ planKeys: SEEDED[code].module_keys, overrides: [], specialties: [DENTISTRY], flags: [], grants: [] }, NOW);

/** One difference between two answers: the key, which side it is on, and the stage that decided it there. */
interface Difference { key: string; side: 'frozen' | 'current' | 'both'; stage: string }

/**
 * The per-customer comparison COMM-05 asks for: every key the two answers disagree about, with the source that caused it. A key both answers carry, or
 * neither, is not a difference - and a difference whose stage is missing is a difference nobody can explain, so it is reported as `unattributed` rather
 * than dropped.
 */
const compare = (frozen: { modules: string[] }, current: Entitlements): Difference[] => {
  const before = new Set(frozen.modules);
  const after = new Set(current.modules);
  const keys = [...new Set([...before, ...after])].sort();
  const differences: Difference[] = [];
  for (const key of keys) {
    const inBefore = before.has(key);
    const inAfter = after.has(key);
    if (inBefore && inAfter) continue;
    differences.push({ key, side: inBefore ? 'frozen' : inAfter ? 'current' : 'both', stage: current.sources[key]?.stage ?? 'unattributed' });
  }
  return differences;
};

describe('the legacy evaluation, frozen (COMM-05)', () => {
  it.each(Object.keys(SEEDED))('reproduces today\'s effective capabilities for the %s plan', (code) => {
    const ent = evaluate(code);
    expect(ent.modules.slice().sort()).toEqual(SEEDED[code].modules);
    expect(ent.readOnlyModules.slice().sort()).toEqual(SEEDED[code].read_only);
    expect(ent.features.length).toBe(SEEDED[code].features);
  });

  it('reports zero unintended differences between each plan and its frozen answer', () => {
    for (const code of Object.keys(SEEDED)) {
      expect({ plan: code, differences: compare(SEEDED[code], evaluate(code)) }).toEqual({ plan: code, differences: [] });
    }
  });

  it('names the source of every difference it does report', () => {
    // An administrator's override is the difference a customer would notice first, and it must arrive with its stage rather than as a bare list of keys.
    const withOverride = compute({
      planKeys: SEEDED.starter.module_keys,
      overrides: [{ key: 'core.accounting', enabled: true, ends_at: new Date(NOW.getTime() + 86_400_000) }],
      specialties: [DENTISTRY], flags: [], grants: [],
    }, NOW);
    const differences = compare(SEEDED.starter, withOverride);
    expect(differences.length).toBeGreaterThan(0);
    for (const difference of differences) {
      expect(PRECEDENCE_STAGES).toContain(difference.stage);
      expect(difference.stage).not.toBe('unattributed');
    }
    expect(differences).toEqual(expect.arrayContaining([{ key: 'core.accounting', side: 'current', stage: 'flags_overrides' }]));
  });

  it('keeps the legacy stage honest: nothing is attributed to an agreement record that does not exist', () => {
    // `STAGES_ELSEWHERE.legacy` says "not an input yet: no agreement record exists (T070 is unbuilt)". While that holds, no key may be attributed to it -
    // the day a grandfathering record exists, this case is what fails first, and the stage list has to grow a real input instead of a note.
    for (const code of Object.keys(SEEDED)) {
      const ent = evaluate(code);
      const legacy = Object.keys(ent.sources).filter((key) => ent.sources[key]?.stage === 'legacy');
      expect({ plan: code, legacy }).toEqual({ plan: code, legacy: [] });
    }
  });
});
