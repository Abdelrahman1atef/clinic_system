import { compute, withheldReasonOf, type Entitlements } from '../../src/modules/entitlement/entitlement.service';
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

/** One difference between two answers: the key, which side it is on, and the source that explains it. */
interface Difference { key: string; side: 'frozen' | 'current'; source: string }

/**
 * Where an answer's position on a key comes from, in the terms COMM-05 asks for.
 *
 * An entitled key names the stage that granted it. A withheld key names the input that refused it (`plan`, `specialty`, `override`, `flag`, `prerequisite`) -
 * the stage alone cannot say that, because the resolver records the stage that decided the key, and a key the plan dropped is still decided at `grants`. A
 * key with neither is `unattributed`, which is a real answer: it is a difference nobody can explain from the answer alone.
 */
const sourceOf = (ent: Entitlements, key: string): string => {
  if (ent.modules.includes(key)) {
    const stage = ent.sources[key]?.stage;
    return stage ? `stage:${stage}` : 'unattributed';
  }
  const withheld = withheldReasonOf(ent, key);
  return withheld ? `withheld:${withheld}` : 'unattributed';
};

/**
 * The per-customer comparison COMM-05 asks for: every key the two answers disagree about, with the source that caused it. A key both answers carry is not a
 * difference; a key one of them lost or gained always is, and it carries its source rather than being dropped.
 */
const compare = (frozen: { modules: string[] }, current: Entitlements): Difference[] => {
  const before = new Set(frozen.modules);
  const after = new Set(current.modules);
  const differences: Difference[] = [];
  for (const key of [...new Set([...before, ...after])].sort()) {
    const inBefore = before.has(key);
    const inAfter = after.has(key);
    if (inBefore === inAfter) continue;
    differences.push({ key, side: inBefore ? 'frozen' : 'current', source: sourceOf(current, key) });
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
    for (const difference of differences) expect(difference.source).not.toBe('unattributed');
    expect(differences).toEqual([{ key: 'core.accounting', side: 'current', source: 'stage:flags_overrides' }]);
  });

  it('reports a removal with the input that caused it, instead of dropping it', () => {
    // A key the frozen answer has and the current one does not is the difference a customer feels most. It must arrive with its source rather than vanish,
    // because a comparison that silently omits what a customer lost is worse than no comparison.
    const shrunk = compute({ planKeys: SEEDED.starter.module_keys.filter((key) => key !== 'core.reports'), overrides: [], specialties: [DENTISTRY], flags: [], grants: [] }, NOW);
    // The plan is what dropped it, and the comparison says so. The stage alone would not: the key is still decided at `grants`, so a report that named only
    // the stage would tell the reader the rule that ran and not the input that changed.
    expect(compare(SEEDED.starter, shrunk)).toEqual([{ key: 'core.reports', side: 'frozen', source: 'withheld:plan' }]);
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
