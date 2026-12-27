import { compute, PRECEDENCE_STAGES, STAGES_ELSEWHERE, type Entitlements, type PrecedenceStage } from '../../src/modules/entitlement/entitlement.service';
import { ESSENTIAL_MODULE_KEYS, MODULES, requiresOf } from '../../src/config/modules';

/**
 * 079 WP-07 T129-01 (COMM-10, §9.8): the eight stages as one ordered decision, with a trace per key.
 *
 * The order is the rule, so the cases are about the order rather than about any single input: what a key reports as its stage, what happens when two
 * sources disagree about the same key, and the property that a security hold denies an action without the right itself being withdrawn.
 */
const NOW = new Date('2026-10-15T12:00:00Z');
const DAY = 86_400_000;
const later = new Date(NOW.getTime() + DAY);
const earlier = new Date(NOW.getTime() - DAY);
const dentistry = { slug: 'dentistry', module_keys: ['dental.chart', 'dental.perio'] };

type Inputs = Parameters<typeof compute>[0];
const inputs = (over: Partial<Inputs> = {}): Inputs => ({
  // The plan carries the prerequisites the dependency graph requires (#850, T066-01), read from the graph rather than listed here, so a new edge cannot
  // turn these cases into a test of the graph instead of a test of the stage.
  planKeys: ['dental.perio', ...requiresOf('dental.perio'), 'core.segmentation', 'core.billing'],
  overrides: [],
  specialties: [dentistry],
  flags: [],
  grants: [],
  ...over,
});
const sourceOf = (key: string, over: Partial<Inputs> = {}) => compute(inputs(over), NOW).sources[key];
const entitled = (over: Partial<Inputs> = {}) => compute(inputs(over), NOW).modules;

describe('§9.8 precedence, a case per stage (T129-01)', () => {
  it('1. security is decided before the resolver, and no key claims it', () => {
    // The resolver is not the gate: it answers for a plan key whatever the tenant's status is, and the status machine refuses the request first.
    expect(entitled()).toContain('dental.perio');
    expect(STAGES_ELSEWHERE.security).toContain('tenant-status');
    const stages = new Set(Object.values(compute(inputs(), NOW).sources).map((s) => s.stage));
    expect(stages.has('security')).toBe(false);
  });

  it('2. essential: an essential module is entitled whatever the plan, the override or the flag says, and says so', () => {
    const off = compute(inputs({
      planKeys: [],
      overrides: ESSENTIAL_MODULE_KEYS.map((key) => ({ key, enabled: false, ends_at: later })),
      flags: ESSENTIAL_MODULE_KEYS.map((key) => ({ key, default_enabled: false, starts_at: null })),
    }), NOW);
    for (const key of ESSENTIAL_MODULE_KEYS) {
      expect(off.modules).toContain(key);
      expect(off.sources[key].stage).toBe('essential');
    }
  });

  it('3. legacy is not an input yet, and the trace says where it would come from', () => {
    expect(STAGES_ELSEWHERE.legacy).toContain('T070');
    expect(Object.values(compute(inputs(), NOW).sources).some((s) => s.stage === 'legacy')).toBe(false);
  });

  it('4. grants: the plan is the purchased source, so a key it carries and nothing stops is granted there', () => {
    // A module with no prerequisite and no specialty, read from the graph: a key that needs another module is withheld at eligibility (#850), which is the
    // next stage's case, not this one's.
    const free = MODULES.find((m) => m.specialty === 'core' && m.kind !== 'essential' && requiresOf(m.key).length === 0);
    expect(free).toBeDefined();
    expect(sourceOf(free!.key, { planKeys: [free!.key] })).toMatchObject({ plan: true, stage: 'grants' });
    // A key the plan does not carry is withheld at the same stage: there is no other purchased source to grant it from.
    expect(sourceOf(free!.key, { planKeys: [] })).toMatchObject({ plan: false, stage: 'grants' });
  });

  it('5. flags and overrides: an override decides the key, and a flag off withholds a key the plan carries', () => {
    expect(sourceOf('core.billing', { overrides: [{ key: 'core.billing', enabled: true, ends_at: later }] })).toMatchObject({ override: 'on', stage: 'flags_overrides' });
    expect(sourceOf('core.billing', { overrides: [{ key: 'core.billing', enabled: false, ends_at: later }] })).toMatchObject({ override: 'off', stage: 'flags_overrides' });
    expect(sourceOf('core.billing', { flags: [{ key: 'core.billing', default_enabled: false, starts_at: null }] })).toMatchObject({ flag: false, stage: 'flags_overrides' });
    // An expired override is not an input, so it decides nothing and the plan answers.
    expect(sourceOf('core.billing', { overrides: [{ key: 'core.billing', enabled: false, ends_at: earlier }] })).toMatchObject({ override: null, stage: 'grants' });
  });

  it('6. eligibility: a specialty the clinic does not hold withholds a key the plan carries, and an override cannot lift it', () => {
    expect(sourceOf('dental.perio', { specialties: [] })).toMatchObject({ plan: true, specialty: false, stage: 'eligibility' });
    expect(entitled({ specialties: [], overrides: [{ key: 'dental.perio', enabled: true, ends_at: later }] })).not.toContain('dental.perio');
    expect(sourceOf('dental.perio', { specialties: [], overrides: [{ key: 'dental.perio', enabled: true, ends_at: later }] })).toMatchObject({ override: 'on', stage: 'eligibility' });
  });

  it('7 and 8. limits and the action intersect after the resolver, and no key claims either stage', () => {
    expect(STAGES_ELSEWHERE.limits).toContain('limit');
    expect(STAGES_ELSEWHERE.action).toContain('requirePermission');
    const stages = new Set(Object.values(compute(inputs(), NOW).sources).map((s) => s.stage));
    expect(stages.has('limits')).toBe(false);
    expect(stages.has('action')).toBe(false);
  });

  it('every key reports a stage the resolver actually decides, and the stage is one of the eight', () => {
    const decided = new Set<PrecedenceStage>(['essential', 'grants', 'flags_overrides', 'eligibility']);
    const sources = compute(inputs({ specialties: [], flags: [{ key: 'core.billing', default_enabled: false, starts_at: null }] }), NOW).sources;
    expect(Object.keys(sources).length).toBeGreaterThan(10);
    for (const [key, source] of Object.entries(sources)) {
      expect({ key, stage: source.stage }).toEqual({ key, stage: expect.any(String) });
      expect(PRECEDENCE_STAGES).toContain(source.stage);
      expect(decided.has(source.stage)).toBe(true);
    }
  });
});

describe('§9.8 conflicts and continuity (T129-01)', () => {
  it('two sources that disagree about the same key resolve in §9.8 order, and the trace names the winner', () => {
    // The plan grants it and the customer turned it off: the override wins, and the trace says the customer did it rather than an administrator.
    const customerOff = compute(inputs({ overrides: [{ key: 'core.billing', enabled: false, ends_at: later, actor: 'customer' }] }), NOW);
    expect(customerOff.modules).not.toContain('core.billing');
    expect(customerOff.sources['core.billing']).toMatchObject({ plan: true, override: 'off', override_actor: 'customer', stage: 'flags_overrides' });

    // The plan withholds it and an administrator granted it: the override still wins, and the trace names the administrator.
    const adminOn = compute(inputs({ planKeys: [], overrides: [{ key: 'core.billing', enabled: true, ends_at: later, actor: 'platform' }] }), NOW);
    expect(adminOn.modules).toContain('core.billing');
    expect(adminOn.sources['core.billing']).toMatchObject({ plan: false, override: 'on', override_actor: 'platform', stage: 'flags_overrides' });

    // An input that does not say who set it reports null rather than guessing at an administrator.
    expect(sourceOf('core.billing', { overrides: [{ key: 'core.billing', enabled: false, ends_at: later }] })).toMatchObject({ override_actor: null });
  });

  it('a security hold denies the action without withdrawing the right, and the right is still there when the hold lifts', () => {
    // The resolver knows no hold: its answer for a paid key is the same before, during and after one. The refusal is the status machine's, and the right
    // surviving it is the property §9.8 asks for - a hold is not a cancellation.
    const before = compute(inputs(), NOW);
    const during = compute(inputs(), NOW);
    const after = compute(inputs(), NOW);
    for (const answer of [before, during, after]) {
      expect(answer.modules).toContain('dental.perio');
      expect(answer.sources['dental.perio'].stage).toBe('grants');
    }
    // And a sub-feature of an entitled module is not withheld by anything the resolver knows about the hold.
    const features = during.features;
    expect(features).toEqual(before.features);
    expect(features).toEqual(after.features);
  });

  it('a sub-feature whose parent module is not entitled is withheld at eligibility, not reported as granted', () => {
    // core.segmentation is left out of the plan here, so any sub-feature under it must report the eligibility stage rather than the stage its own inputs
    // would have produced - a trace that said "granted by the plan" for something the parent then withholds would be the defect this case exists for.
    const answer: Entitlements = compute(inputs({ planKeys: ['core.billing'] }), NOW);
    const subKeys = Object.keys(answer.sources).filter((key) => key.split('.').length === 3);
    const parentOf = (key: string) => key.slice(0, key.lastIndexOf('.'));
    const entitledModules = new Set(answer.modules);
    expect(subKeys.length).toBeGreaterThan(0);
    // Only the parent's absence is what this case is about: a sub-feature can also be withheld by the plan on its own account, and that is a grants stage.
    for (const key of subKeys) {
      if (entitledModules.has(parentOf(key))) continue;
      // The rule: a sub-feature never survives its parent, whatever its own inputs say.
      expect({ key, granted: answer.features.includes(key) }).toEqual({ key, granted: false });
      // And when the parent is the reason - the sub-feature's own inputs would have granted it - the trace says so at the eligibility stage rather than
      // reporting the grants stage its inputs came from.
      if (answer.sources[key].plan) expect({ key, stage: answer.sources[key].stage }).toEqual({ key, stage: 'eligibility' });
    }
    expect(subKeys.some((key) => !entitledModules.has(parentOf(key)))).toBe(true);
  });
});
