import { CLOUD_ONLY_PREFIXES, LOCAL_OUTBOUND, OUTBOUND_TARGETS, refusalFor } from '../../src/shared/profile-routes';

/**
 * WP-02 T017-01: the outbound decisions and the cloud-only routes.
 *
 * The point of these tests is coverage rather than behaviour: a tenth outbound target, or a route that depends on a
 * capability nobody listed, has to fail here rather than be discovered on a disconnected machine.
 */

describe('every outbound target has a decision for a local installation', () => {
  it('covers the nine targets the matrix lists, with no extra and none missing', () => {
    expect(OUTBOUND_TARGETS).toHaveLength(9);
    expect([...OUTBOUND_TARGETS].sort()).toEqual(Object.keys(LOCAL_OUTBOUND).sort());
  });

  it('decides local, none or excluded for each, and says what carries the decision', () => {
    for (const target of OUTBOUND_TARGETS) {
      const entry = LOCAL_OUTBOUND[target];
      expect(['local', 'none', 'excluded']).toContain(entry.decision);
      // A decision without the setting that carries it is a note, not a decision.
      expect(entry.setting.trim().length).toBeGreaterThan(0);
      expect(entry.why.trim().length).toBeGreaterThan(0);
    }
  });

  it('keeps the one capability a clinic uses all day, and turns off the ones that cannot work', () => {
    // Documents must keep working, so s3 has a local substitute rather than being turned off.
    expect(LOCAL_OUTBOUND.s3.decision).toBe('local');
    // Everything that reaches the internet either fails visibly or is not part of the installation.
    for (const target of ['smtp', 'sms_gateway', 'whatsapp', 'payment_gateway', 'error_tracking'] as const) {
      expect(LOCAL_OUTBOUND[target].decision).toBe('none');
    }
    for (const target of ['meta_graph', 'dns', 'einvoicing'] as const) {
      expect(LOCAL_OUTBOUND[target].decision).toBe('excluded');
    }
  });
});

describe('a route that exists for a hosted installation is refused by capability', () => {
  const hosted = { console: true, publicSite: true };
  const local = { console: false, publicSite: false };

  it('pins which capability each prefix needs, so a reassignment cannot pass unnoticed', () => {
    expect(CLOUD_ONLY_PREFIXES.map((entry) => [entry.prefix, entry.capability])).toEqual([
      ['/api/v1/platform', 'console'],
      ['/api/public', 'publicSite'],
      ['/api/v1/webhooks', 'publicSite'],
    ]);
  });

  it.each(CLOUD_ONLY_PREFIXES.map((entry) => [entry.prefix, entry.capability] as const))(
    '%s depends on %s and is refused when that capability is absent',
    (prefix, capability) => {
      expect(refusalFor(prefix, local)).not.toBeNull();
      expect(refusalFor(`${prefix}/anything`, local)).not.toBeNull();
      // With the capability present, nothing is refused.
      expect(refusalFor(prefix, hosted)).toBeNull();
      expect(refusalFor(`${prefix}/anything`, hosted)).toBeNull();
      // Each prefix names the capability it actually needs.
      expect(refusalFor(prefix, local)!.capability).toBe(capability);
    },
  );

  it('does not refuse a path that merely starts with the same letters', () => {
    expect(refusalFor('/api/v1/platforms', local)).toBeNull();
    expect(refusalFor('/api/publicity', local)).toBeNull();
    expect(refusalFor('/api/v1/patients', local)).toBeNull();
    expect(refusalFor('/api/v1/billing', local)).toBeNull();
  });

  it('refuses each prefix for its own capability, not for the profile as a whole', () => {
    // The public site absent, the console present: signup is refused and the console is not.
    expect(refusalFor('/api/public/signup', { console: true, publicSite: false })).not.toBeNull();
    expect(refusalFor('/api/v1/platform/tenants', { console: true, publicSite: false })).toBeNull();
    // The console absent, the public site present: the console is refused and signup is not.
    expect(refusalFor('/api/v1/platform/tenants', { console: false, publicSite: true })).not.toBeNull();
    expect(refusalFor('/api/public/signup', { console: false, publicSite: true })).toBeNull();
  });
});

describe('the refusal is readable to the person who meets it', () => {
  it('has a message in both languages, because the catalogue holds every code', () => {
    const en = require('../../src/config/locales/en/translation.json');
    const ar = require('../../src/config/locales/ar/translation.json');
    expect(typeof en.errors.not_in_this_profile).toBe('string');
    expect(typeof ar.errors.not_in_this_profile).toBe('string');
    expect(en.errors.not_in_this_profile.length).toBeGreaterThan(20);
    expect(ar.errors.not_in_this_profile.length).toBeGreaterThan(20);
  });
});
