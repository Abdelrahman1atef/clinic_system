import { compute, localEntitlements } from '../../src/modules/entitlement/entitlement.service';
import { MODULE_KEYS, TOGGLEABLE_MODULE_KEYS } from '../../src/config/modules';

/**
 * T139: the Owner's switches on a local installation.
 *
 * A local clinic has no plan, so the resolver's local branch is the only thing that decides what it runs - and until this change that branch read the
 * specialty and nothing else, which meant a switch written on the machine had no effect on the machine. These cases hold the rule the switch exists
 * for: off is off, on is on, an untouched clinic runs everything, and an essential module cannot be switched off at all.
 *
 * They are table cases on the pure function rather than on the database, because the rule is the function's: the row that carries the switch is
 * `tenant_feature_overrides`, read in `entitlement.repository.ts`, and the route cases that prove the write reaches a request live with the other
 * route tests.
 */
const overrides = (...rows: Array<[string, boolean]>) => rows.map(([key, enabled]) => ({ key, enabled }));
const local = (rows: Array<{ key: string; enabled: boolean }> = []) => localEntitlements([], rows);

describe('T139: the local profile reads the Owner\'s switches', () => {
  it('runs every module when nothing was switched off', () => {
    expect(local().modules).toEqual([...MODULE_KEYS]);
    expect(local().readOnlyModules).toEqual([]);
  });

  it('stops running a tool module that was switched off, and keeps it out of features', () => {
    const ent = local(overrides(['core.reports', false]));
    expect(ent.modules).not.toContain('core.reports');
    expect(ent.features).not.toContain('core.reports');
    // A tool module is refused outright, not left readable.
    expect(ent.readOnlyModules).not.toContain('core.reports');
  });

  it('keeps a records module readable when it is switched off, and refuses everything else (P33)', () => {
    const ent = local(overrides(['core.inventory', false]));
    expect(ent.modules).not.toContain('core.inventory');
    expect(ent.readOnlyModules).toContain('core.inventory');
    expect(ent.features).not.toContain('core.inventory');
  });

  it('switches a module back on when the row says so', () => {
    const off = local(overrides(['core.reports', false]));
    const backOn = local(overrides(['core.reports', true]));
    expect(off.modules).not.toContain('core.reports');
    expect(backOn.modules).toContain('core.reports');
  });

  it('ignores a row that tries to switch off an essential module', () => {
    const essential = MODULE_KEYS.find((key) => !TOGGLEABLE_MODULE_KEYS.includes(key)) as string;
    expect(essential).toBeTruthy();
    const ent = local(overrides([essential, false]));
    expect(ent.modules).toContain(essential);
    expect(ent.readOnlyModules).not.toContain(essential);
  });

  it('never offers an essential module as toggleable', () => {
    expect(TOGGLEABLE_MODULE_KEYS.length).toBeGreaterThan(0);
    expect(TOGGLEABLE_MODULE_KEYS).not.toContain('core.patients');
    expect(TOGGLEABLE_MODULE_KEYS).not.toContain('core.scheduling');
    expect(TOGGLEABLE_MODULE_KEYS).toContain('core.reports');
  });

  it('reaches the same answer through compute on the local profile', () => {
    const now = new Date('2026-12-30T00:00:00Z');
    const inputs = {
      planKeys: [] as string[],
      overrides: overrides(['core.reports', false]).map((o) => ({ ...o, ends_at: null, actor: 'customer' as const })),
      specialties: [] as Array<{ slug: string; module_keys: string[] }>,
      flags: [] as never[],
      grants: [] as never[],
    };
    const ent = compute(inputs, now, 'local');
    expect(ent.modules).not.toContain('core.reports');
  });

  it('still applies the specialty the clinic runs, on top of the switches', () => {
    const ent = localEntitlements([{ slug: 'dentistry', module_keys: ['dental.chart', 'dental.perio'] }], overrides(['dental.perio', false]));
    expect(ent.modules).toContain('dental.chart');
    expect(ent.modules).not.toContain('dental.perio');
    expect(ent.modules).not.toContain('derm.chart');
  });

  it('stops running a specialty that was switched off, and keeps the records it holds', () => {
    const ent = localEntitlements([{ slug: 'dentistry', module_keys: ['dental.chart', 'dental.perio'], enabled: false, is_primary: false }]);
    expect(ent.modules).not.toContain('dental.chart');
    // Both are records modules: what the clinic already holds stays readable (P33), and nothing else in them is allowed.
    expect(ent.readOnlyModules).toContain('dental.chart');
    expect(ent.readOnlyModules).toContain('dental.perio');
    expect(ent.modules).toContain('core.patients');
  });

  it('never switches off the primary specialty', () => {
    const ent = localEntitlements([{ slug: 'dentistry', module_keys: ['dental.chart'], enabled: false, is_primary: true }]);
    expect(ent.modules).toContain('dental.chart');
  });

  it('keeps the meaning of "no specialty recorded" - an install runs everything', () => {
    expect(localEntitlements([]).modules).toContain('dental.chart');
    expect(localEntitlements([]).modules).toContain('derm.chart');
  });

  it('leaves one specialty running when the other is switched off', () => {
    const ent = localEntitlements([
      { slug: 'dentistry', module_keys: ['dental.chart'], enabled: true, is_primary: true },
      { slug: 'dermatology', module_keys: ['derm.chart'], enabled: false, is_primary: false },
    ]);
    expect(ent.modules).toContain('dental.chart');
    expect(ent.modules).not.toContain('derm.chart');
    expect(ent.readOnlyModules).toContain('derm.chart');
  });
});
