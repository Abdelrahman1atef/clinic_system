import { compute, withheldReasonOf, WITHHELD_MESSAGES } from '../../src/modules/entitlement/entitlement.service';
import { MODULES, missingPrerequisites, requiresOf, validateGraph, type ModuleDefinition } from '../../src/config/modules';

/**
 * 079 WP-07 T066-01 (G10, FR-027): the dependency graph as data, refused at import and applied by the resolver.
 *
 * The mapping from master §9.3's twenty capabilities to registry keys is WP-07's spec §3.2 (the work package's own `spec.md`, section 3.2); these
 * cases assert the edges that table implies, not a copy of the table. The three refusals - unknown key, self-reference, cycle - are exercised on
 * fabricated graphs, because the real one is valid and a validator only proven on valid input proves nothing.
 */
const now = new Date('2026-12-26T00:00:00Z');
const inputs = (over: Partial<{ planKeys: string[]; overrides: Array<{ key: string; enabled: boolean; ends_at: Date }>; specialties: Array<{ slug: string; module_keys: string[] }>; flags: Array<{ key: string; default_enabled: boolean; starts_at: Date | null }>; grants: Array<{ key: string; ends_at: Date | null }> }> = {}) => ({
  planKeys: over.planKeys ?? [],
  overrides: over.overrides ?? [],
  specialties: over.specialties ?? [],
  flags: over.flags ?? [],
  grants: over.grants ?? [],
});

const def = (key: string, requires: string[] = []): ModuleDefinition => ({ key, kind: 'tool', specialty: 'core', resources: [], name_key: `modules.${key}.name`, requires });

describe('the module dependency graph (079 WP-07 T066-01)', () => {
  it('holds the edges §9.3 implies, and the real graph passes its own validator', () => {
    expect(() => validateGraph(MODULES)).not.toThrow();
    expect(requiresOf('dental.perio')).toEqual(['dental.chart']);
    expect(requiresOf('dental.perio.research')).toEqual(['dental.perio']);
    expect(requiresOf('core.procurement')).toEqual(['core.inventory']);
    expect(requiresOf('core.billing.insurance')).toEqual(['core.billing']);
    expect(requiresOf('core.communication.automations.all')).toEqual(['core.communication.automations.basic']);
    // A module that stands alone says so, rather than being assumed to.
    expect(requiresOf('core.accounting')).toEqual([]);
    expect(requiresOf('core.inventory')).toEqual([]);
  });

  it('refuses a key nobody defined, a self-reference and a cycle, and names the loop', () => {
    expect(() => validateGraph([def('a', ['ghost'])])).toThrow(/a requires ghost/);
    expect(() => validateGraph([def('a', ['a'])])).toThrow(/requires itself/);
    expect(() => validateGraph([def('a', ['b']), def('b', ['c']), def('c', ['a'])])).toThrow(/cycle: a -> b -> c -> a/);
  });

  it('withholds a module whose prerequisite the plan does not carry, and names the prerequisite', () => {
    // The specialty is held, so the graph is the only thing withholding it - otherwise the answer would be "no dentistry here", which is a
    // different and earlier reason.
    const dentistry = [{ slug: 'dentistry', module_keys: [] }];
    const ent = compute(inputs({ planKeys: ['dental.perio'], specialties: dentistry }), now);

    expect(ent.modules).not.toContain('dental.perio');
    expect(ent.sources['dental.perio'].prerequisite).toBe('dental.chart');
    expect(withheldReasonOf(ent, 'dental.perio')).toBe('prerequisite');
    expect(WITHHELD_MESSAGES.prerequisite.message).toBe('errors.module_requires_prerequisite');
  });

  it('grants the pair when both are bought, and keeps a withheld record module readable rather than gone', () => {
    const dentistry = [{ slug: 'dentistry', module_keys: [] }];
    const both = compute(inputs({ planKeys: ['dental.chart', 'dental.perio'], specialties: dentistry }), now);
    expect(both.modules).toContain('dental.perio');

    // `dental.perio` is a `records` module: withheld, its existing rows stay readable, which is what P33 promises a clinic.
    const chartOnly = compute(inputs({ planKeys: ['dental.chart'], specialties: dentistry }), now);
    // P33 holds for a graph refusal exactly as for a plan one: `dental.perio` is a `records` module, so its existing rows stay readable and only
    // new use is refused. A prerequisite that hid a patient's periodontal chart would be worse than the capability being missing.
    expect(chartOnly.modules).toContain('dental.chart');
    expect(chartOnly.readOnlyModules).toContain('dental.perio');
    // The reason a clinic reads is still the plan's, because it never bought the module at all - the graph is the last word, not the first, and
    // telling this clinic "you need the chart" would answer a question it did not ask.
    expect(withheldReasonOf(chartOnly, 'dental.perio')).toBe('plan');
    const none = compute(inputs({ planKeys: [], specialties: dentistry }), now);
    expect(none.readOnlyModules).toContain('dental.perio');
  });

  it('withholds a whole chain, not just the first link, when the root is missing', () => {
    // automations.all needs basic, basic needs manual: buying only "all" entitles none of the three.
    const ent = compute(inputs({ planKeys: ['core.communication.automations.all'] }), now);
    expect(ent.modules).not.toContain('core.communication.automations.all');
    expect(ent.sources['core.communication.automations.all'].prerequisite).toBe('core.communication.automations.basic');

    const ok = compute(inputs({ planKeys: ['core.communication.manual', 'core.communication.automations.basic', 'core.communication.automations.all'] }), now);
    expect(ok.modules).toContain('core.communication.automations.all');
  });

  it('names the prerequisite before a purchase, so the console can say what is missing', () => {
    expect(missingPrerequisites(['dental.perio', 'core.reports'], new Set())).toEqual([{ key: 'dental.perio', missing: 'dental.chart' }]);
    // Holding the prerequisite is what makes the difference, so the same call with it answers nothing missing.
    expect(missingPrerequisites(['dental.perio', 'core.reports'], new Set(['dental.chart']))).toEqual([]);
  });
});
