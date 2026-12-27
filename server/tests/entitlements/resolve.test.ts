import { compute, localEntitlements, withheldReasonOf } from '../../src/modules/entitlement/entitlement.service';
import { ESSENTIAL_MODULE_KEYS, FEATURE_KEYS, MODULE_KEYS, MODULES } from '../../src/config/modules';

/** 028 (§25 P32): plan ∋ / ∌, override on / off / expired, specialty has / lacks, flag on / off / scheduled, essentials. */
const NOW = new Date('2026-10-15T12:00:00Z');
const DAY = 86_400_000;
const later = new Date(NOW.getTime() + DAY);
const earlier = new Date(NOW.getTime() - DAY);

type Inputs = Parameters<typeof compute>[0];
const dentistry = { slug: 'dentistry', module_keys: ['dental.chart', 'dental.perio'] };

const inputs = (over: Partial<Inputs> = {}): Inputs => ({
  // 079 T066-01: the plan carries each module's prerequisite too, because a child without its parent is withheld by the graph - the cases below
  // are about P32's sources, so the graph must not be the thing deciding them.
  planKeys: ['dental.chart', 'dental.perio', 'core.communication.manual', 'core.segmentation', 'core.billing'],
  overrides: [],
  specialties: [dentistry],
  flags: [],
  grants: [],
  ...over,
});
const entitled = (over: Partial<Inputs> = {}) => compute(inputs(over), NOW).modules;

describe('entitlement resolution (P32)', () => {
  it('plan contains the module: on; plan lacks it: off', () => {
    expect(entitled()).toContain('dental.perio');
    expect(entitled({ planKeys: ['core.billing'] })).not.toContain('dental.perio');
  });

  it('essential modules are on whatever the plan, override or flag says', () => {
    const off = entitled({
      planKeys: [],
      overrides: ESSENTIAL_MODULE_KEYS.map((key) => ({ key, enabled: false, ends_at: later })),
      flags: ESSENTIAL_MODULE_KEYS.map((key) => ({ key, default_enabled: false, starts_at: null })),
    });
    for (const key of ESSENTIAL_MODULE_KEYS) expect(off).toContain(key);
  });

  it('a live override turns a module on or off; an expired one is ignored', () => {
    expect(entitled({ planKeys: [], overrides: [{ key: 'dental.chart', enabled: true, ends_at: later }, { key: 'dental.perio', enabled: true, ends_at: later }] })).toContain('dental.perio');
    expect(entitled({ overrides: [{ key: 'dental.perio', enabled: false, ends_at: later }] })).not.toContain('dental.perio');
    expect(entitled({ planKeys: [], overrides: [{ key: 'dental.perio', enabled: true, ends_at: earlier }] })).not.toContain('dental.perio');
    expect(entitled({ overrides: [{ key: 'dental.perio', enabled: false, ends_at: earlier }] })).toContain('dental.perio');
  });

  it('a dentistry module needs the Dentistry specialty; a core module does not', () => {
    const lacking = entitled({ specialties: [] });
    expect(lacking).not.toContain('dental.perio');
    expect(lacking).toContain('core.segmentation');
    // an override cannot lift the specialty requirement
    expect(entitled({ specialties: [], overrides: [{ key: 'dental.perio', enabled: true, ends_at: later }] })).not.toContain('dental.perio');
  });

  it('a global flag that is off or not started yet removes the module; a started one keeps it', () => {
    expect(entitled({ flags: [{ key: 'core.segmentation', default_enabled: false, starts_at: null }] })).not.toContain('core.segmentation');
    expect(entitled({ flags: [{ key: 'core.segmentation', default_enabled: true, starts_at: later }] })).not.toContain('core.segmentation');
    expect(entitled({ flags: [{ key: 'core.segmentation', default_enabled: true, starts_at: earlier }] })).toContain('core.segmentation');
    expect(entitled({ flags: [{ key: 'core.segmentation', default_enabled: true, starts_at: null }] })).toContain('core.segmentation');
  });

  it('a live override beats the global flag in both directions (FR-024): pilot for one clinic, stop for one', () => {
    const off = { key: 'core.segmentation', default_enabled: false, starts_at: null };
    const on = { key: 'core.segmentation', default_enabled: true, starts_at: null };
    expect(entitled({ flags: [off], overrides: [{ key: 'core.segmentation', enabled: true, ends_at: later }] })).toContain('core.segmentation');
    expect(entitled({ flags: [on], overrides: [{ key: 'core.segmentation', enabled: false, ends_at: later }] })).not.toContain('core.segmentation');
    expect(entitled({ flags: [off], overrides: [{ key: 'core.segmentation', enabled: true, ends_at: earlier }] })).not.toContain('core.segmentation');
  });

  it('record modules that are not entitled are read-only; tool modules are simply off', () => {
    const r = compute(inputs({ planKeys: ['core.segmentation'] }), NOW);
    expect(r.readOnlyModules).toEqual(expect.arrayContaining(['dental.perio', 'core.billing', 'core.documents']));
    expect(r.readOnlyModules).not.toContain('core.segmentation');
    expect(r.readOnlyModules).not.toContain('core.reports');
    expect(r.modules).not.toContain('core.reports');
    for (const key of r.readOnlyModules) expect(MODULES.find((m) => m.key === key)?.kind).toBe('records');
  });

  it('sub-features need their own entitlement and their parent module', () => {
    const base = { planKeys: ['dental.chart', 'dental.perio', 'dental.perio.3d'] };
    expect(compute(inputs(base), NOW).features).toContain('dental.perio.3d');
    expect(compute(inputs({ planKeys: ['dental.chart', 'dental.perio'] }), NOW).features).not.toContain('dental.perio.3d');
    expect(compute(inputs({ planKeys: ['dental.perio.3d'] }), NOW).features).not.toContain('dental.perio.3d');
    expect(compute(inputs({ ...base, flags: [{ key: 'dental.perio.3d', default_enabled: false, starts_at: null }] }), NOW).features).not.toContain('dental.perio.3d');
  });

  it('reports the source of every key', () => {
    const r = compute(inputs({ overrides: [{ key: 'core.segmentation', enabled: false, ends_at: later }], flags: [{ key: 'core.segmentation', default_enabled: true, starts_at: null }] }), NOW);
    expect(r.sources['core.segmentation']).toMatchObject({ plan: true, override: 'off', specialty: true, flag: true, essential: false });
    expect(r.sources['core.patients']).toMatchObject({ essential: true });
  });
});

/**
 * 079 WP-02 (#552): a local installation has no plan to consult. Every module and every sub-feature is entitled whatever the inputs say, nothing is
 * withheld, and the "ask the owner about the plan" screen is therefore unreachable. The last case is the one that matters: hosted is untouched.
 */
describe('a local installation has no plan (079 #552)', () => {
  const nothing = { planKeys: [], overrides: [], specialties: [], flags: [] };

  it('entitles every module and every feature, including the ones a hosted plan would withhold', () => {
    const e = compute(inputs(nothing), NOW, 'local');
    expect(e.modules).toEqual([...MODULE_KEYS]);
    expect(e.features).toEqual([...FEATURE_KEYS]);
    expect(e.readOnlyModules).toEqual([]);
    expect(e.modules).toContain('core.accounting');
    expect(e.modules).toContain('core.communication.manual');
  });

  it('withholds no module, so no screen can render the not-in-plan message', () => {
    const e = compute(inputs(nothing), NOW, 'local');
    // Every module key, which is what the permission filter and `withheldReason` are asked about. A new module added to
    // `MODULES` is covered by this loop without anyone editing the test, which is the point of it.
    for (const key of MODULE_KEYS) expect(withheldReasonOf(e, key)).toBeNull();
  });

  it('records no entitlement source, because nothing was consulted', () => {
    expect(compute(inputs(nothing), NOW, 'local').sources).toEqual({});
    expect(localEntitlements().sources).toEqual({});
  });

  it('does not change hosted: the same empty inputs still withhold everything but the essentials', () => {
    const hosted = compute(inputs(nothing), NOW);
    expect(hosted.modules).not.toContain('core.accounting');
    expect(hosted.readOnlyModules).toContain('core.accounting');
    expect(withheldReasonOf(hosted, 'core.accounting')).toBe('plan');
  });
});
