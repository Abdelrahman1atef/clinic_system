import { compute } from '../../src/modules/entitlement/entitlement.service';
import { MODULE_KEYS } from '../../src/config/modules';

/**
 * 079 (specialty at setup, and #552 revised): a local installation has no plan, so the plan withholds nothing - but the
 * specialty is not a purchase, it is what kind of clinic this is, and the modules a clinic runs follow it. A dentistry
 * clinic on its own machine runs the dental chart and not the skin record, as a hosted one holding dentistry does. A
 * clinic that recorded no specialty keeps every module: an install must never lose a chart it is already using.
 */
type Held = { slug: string; module_keys: string[] };

const inputs = (specialties: Held[]) => ({ planKeys: [] as string[], overrides: [] as never[], specialties, flags: [] as never[], grants: [] as never[] });
const NOW = new Date('2026-12-25T00:00:00Z');

describe('entitlements: the local profile reads the clinic specialty', () => {
  it('keeps every module when no specialty is recorded', () => {
    const local = compute(inputs([]), NOW, 'local');
    expect(local.modules).toEqual([...MODULE_KEYS]);
    expect(local.readOnlyModules).toEqual([]);
  });

  it('runs the dental modules and not the skin record in a dentistry clinic', () => {
    const local = compute(inputs([{ slug: 'dentistry', module_keys: ['dental.chart', 'dental.perio'] }]), NOW, 'local');
    expect(local.modules).toContain('dental.chart');
    expect(local.modules).toContain('dental.perio');
    expect(local.modules).not.toContain('derm.chart');
    // A record module the clinic does not run: its records stay readable, every other action is refused (P33).
    expect(local.readOnlyModules).toContain('derm.chart');
    expect(local.features).not.toContain('derm.chart');
  });

  it('runs the skin record and not the dental chart in a dermatology clinic', () => {
    const local = compute(inputs([{ slug: 'dermatology', module_keys: ['derm.chart'] }]), NOW, 'local');
    expect(local.modules).toContain('derm.chart');
    expect(local.modules).not.toContain('dental.chart');
    expect(local.readOnlyModules).toContain('dental.chart');
  });

  it('keeps the essential modules whatever the specialty', () => {
    const local = compute(inputs([{ slug: 'dermatology', module_keys: ['derm.chart'] }]), NOW, 'local');
    expect(local.modules).toEqual(expect.arrayContaining(['core.patients', 'core.scheduling', 'core.encounters', 'core.admin']));
  });

  it('answers what the hosted path answers for a clinic whose plan holds every module', () => {
    const specialties = [{ slug: 'dentistry', module_keys: ['dental.chart', 'dental.perio'] }];
    const hosted = compute({ ...inputs(specialties), planKeys: [...MODULE_KEYS] }, NOW, 'hosted');
    expect(compute(inputs(specialties), NOW, 'local').modules).toEqual(hosted.modules);
  });
});
