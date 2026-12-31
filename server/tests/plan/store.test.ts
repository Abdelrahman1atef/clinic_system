import { compute, purchaseWithheldBy, withheldReasonOf, type Entitlements } from '../../src/modules/entitlement/entitlement.service';
import { MODULES, missingPrerequisites } from '../../src/config/modules';
import { storeOf } from '../../src/modules/plan/store.service';

/**
 * 079 WP-24 T140-01 (G74, LIFE-02): the store shows what the catalogue defines, and nothing it shows contradicts what the resolver would grant.
 *
 * The agreement is asserted against `compute`'s own output rather than against a snapshot of the store, so a change to either side that pulls them
 * apart fails here. The store adds no rule of its own; what it adds is the forward look, and that is `missingPrerequisites` - the same function the
 * purchase path names its refusal with.
 */
const now = new Date('2026-12-31T00:00:00Z');
const inputs = (
  over: Partial<{
    planKeys: string[];
    overrides: Array<{ key: string; enabled: boolean; ends_at: Date | null; set_by?: string }>;
    specialties: Array<{ slug: string; module_keys: string[] }>;
    flags: Array<{ key: string; default_enabled: boolean; starts_at: Date | null }>;
    grants: Array<{ key: string; ends_at: Date | null }>;
  }> = {}
) => ({
  planKeys: over.planKeys ?? [],
  overrides: over.overrides ?? [],
  specialties: over.specialties ?? [],
  flags: over.flags ?? [],
  grants: over.grants ?? [],
});

const dentistry = [{ slug: 'dentistry', module_keys: ['dental.chart', 'dental.perio'] }];

describe('the store read (079 WP-24 T140-01)', () => {
  it('lists every module in the registry, once each, in the registry order', () => {
    const store = storeOf(compute(inputs(), now));
    expect(store.map((entry) => entry.key)).toEqual(MODULES.map((module) => module.key));
    expect(new Set(store.map((entry) => entry.key)).size).toBe(MODULES.length);
  });

  it('calls a module owned exactly when the resolver grants it, and never the other way round', () => {
    const entitlements: Entitlements = compute(inputs({ planKeys: ['core.inventory', 'core.billing', 'dental.chart'], specialties: dentistry }), now);
    const granted = new Set(entitlements.modules);
    for (const entry of storeOf(entitlements)) {
      expect(entry.state === 'owned').toBe(granted.has(entry.key));
    }
  });

  it('tells a module blocked on its prerequisite from one the clinic has not bought, and names the prerequisite', () => {
    // Nothing bought: `dental.perio` needs `dental.chart`, and the specialty runs dentistry, so the only thing in its way is the chart.
    const empty = storeOf(compute(inputs({ specialties: dentistry }), now));
    const perio = empty.find((entry) => entry.key === 'dental.perio');
    expect(perio?.state).toBe('dependent');
    expect(perio?.missing_prerequisite).toBe('dental.chart');

    // The chart held and the periodontal module not: now it is a purchase, not a dependency, and the store says so by not naming one.
    const chartOnly = storeOf(compute(inputs({ planKeys: ['dental.chart'], specialties: dentistry }), now));
    const afterChart = chartOnly.find((entry) => entry.key === 'dental.perio');
    expect(afterChart?.state).toBe('eligible');
    expect(afterChart?.missing_prerequisite).toBeNull();
  });

  it('never offers a module the clinic\'s specialty excludes, and never blames a prerequisite for it', () => {
    // A clinic that does not run dentistry, on a plan that carries the chart and the periodontal module. The resolver refuses both for the specialty -
    // buying them would still not grant them - so the store must not present them as something a purchase unlocks, and must not answer `dental.perio`
    // with "you need dental.chart" either: the chart is not what stands in the way. `dental.perio.research` needs the periodontal module it annotates,
    // and is refused for the same specialty.
    const store = storeOf(compute(inputs({ planKeys: ['dental.chart', 'dental.perio'] }), now));
    const dental = store.filter((entry) => entry.key.startsWith('dental.'));
    expect(dental.map((entry) => entry.key)).toEqual(['dental.chart', 'dental.perio', 'dental.perio.research']);
    expect(dental.filter((entry) => entry.state === 'eligible')).toEqual([]);
    expect(dental.filter((entry) => entry.state === 'dependent')).toEqual([]);
    expect(dental.every((entry) => entry.state === 'withheld' && entry.withheld_by === 'specialty')).toBe(true);
  });

  it('never offers a module a switch refuses, whether it is off or not yet in force', () => {
    // A plan that carries the module, and a platform switch that is off with no start date: the resolver refuses it for the flag, and buying the module
    // would not turn the switch on, so it is not for sale to this clinic.
    const off = storeOf(compute(inputs({ planKeys: ['core.inventory'], flags: [{ key: 'core.inventory', default_enabled: false, starts_at: null }] }), now));
    const inventory = off.find((entry) => entry.key === 'core.inventory');
    expect(inventory?.state).toBe('withheld');
    expect(inventory?.withheld_by).toBe('flag');

    // Off with a start date in the future is still off: `upsertFlag` sets the two independently, so the console can produce this shape, and the store must
    // not read the date as "coming soon" and offer the module.
    const offLater = compute(
      inputs({ planKeys: ['core.inventory'], flags: [{ key: 'core.inventory', default_enabled: false, starts_at: new Date('2027-06-01T00:00:00Z') }] }),
      now
    );
    expect(offLater.sources['core.inventory'].flag_state).toBe('off');
    const offLaterEntry = storeOf(offLater).find((entry) => entry.key === 'core.inventory');
    expect(offLaterEntry?.state).toBe('withheld');
    expect(offLaterEntry?.withheld_by).toBe('flag');

    // On but not yet in force is refused today as well - the API says no now, whatever it becomes when the date arrives - so it is withheld for the same
    // reason. The difference survives on the entry as `flag_state`, which is what T083 builds `upcoming` from rather than the state.
    const later = compute(
      inputs({ planKeys: ['core.inventory'], flags: [{ key: 'core.inventory', default_enabled: true, starts_at: new Date('2027-06-01T00:00:00Z') }] }),
      now
    );
    expect(later.sources['core.inventory'].flag_state).toBe('not_started');
    const upcoming = storeOf(later).find((entry) => entry.key === 'core.inventory');
    expect(upcoming?.state).toBe('withheld');
    expect(upcoming?.withheld_by).toBe('flag');
    expect(upcoming?.flag_state).toBe('not_started');
  });

  it('never offers a module a live override has switched off', () => {
    // The plan carries the module and the specialty runs; an active override with `enabled: false` refuses it, and a purchase would not lift that switch.
    const entitlements = compute(inputs({ planKeys: ['core.inventory'], overrides: [{ key: 'core.inventory', enabled: false, ends_at: null }] }), now);
    expect(entitlements.sources['core.inventory'].override).toBe('off');
    const entry = storeOf(entitlements).find((candidate) => candidate.key === 'core.inventory');
    expect(entry?.state).toBe('withheld');
    expect(entry?.withheld_by).toBe('override');
  });

  it('answers what a purchase cannot fix, separately from the next step a refusal names', () => {
    // The distinction the store and the refusal both read: `withheldReasonOf` names the next step, so for a module the plan lacks it answers `plan` even
    // when the specialty would refuse that module too - true as a message, and false as an offer. A purchase-facing answer reads the facts instead.
    const noDentistry = compute(inputs(), now);
    expect(withheldReasonOf(noDentistry, 'dental.chart')).toBe('plan');
    expect(purchaseWithheldBy(noDentistry, 'dental.chart')).toBe('specialty');

    // The specialty runs and only the plan is missing: buying it would grant it, so nothing is withheld from a purchase.
    const dentistryRuns = compute(inputs({ specialties: dentistry }), now);
    expect(purchaseWithheldBy(dentistryRuns, 'dental.chart')).toBeNull();

    const overridden = compute(inputs({ planKeys: ['core.inventory'], overrides: [{ key: 'core.inventory', enabled: false, ends_at: null }] }), now);
    expect(purchaseWithheldBy(overridden, 'core.inventory')).toBe('override');

    const flagged = compute(inputs({ planKeys: ['core.inventory'], flags: [{ key: 'core.inventory', default_enabled: false, starts_at: null }] }), now);
    expect(purchaseWithheldBy(flagged, 'core.inventory')).toBe('flag');

    // A module only a prerequisite stands in front of is buyable once that prerequisite is held - not withheld from a purchase.
    const perio = compute(inputs({ planKeys: ['dental.chart'], specialties: dentistry }), now);
    expect(purchaseWithheldBy(perio, 'dental.perio')).toBeNull();
  });

  it('names the same prerequisite the purchase path names, for every dependent module', () => {
    const entitlements = compute(inputs({ planKeys: ['core.inventory'], specialties: dentistry }), now);
    const expected = missingPrerequisites(
      MODULES.map((module) => module.key),
      new Set(entitlements.modules)
    );
    const dependent = storeOf(entitlements).filter((entry) => entry.state === 'dependent');
    expect(dependent.map((entry) => ({ key: entry.key, missing: entry.missing_prerequisite }))).toEqual(expected);
  });
});
