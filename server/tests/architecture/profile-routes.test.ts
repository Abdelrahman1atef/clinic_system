import express from 'express';
import request from 'supertest';
import { CLOUD_ONLY_PREFIXES, LOCAL_OUTBOUND, OUTBOUND_TARGETS, profileRouteGuard, refusalFor } from '../../src/shared/profile-routes';
import { env } from '../../src/config/env';
import { errorResponse } from '../../src/utils/response';

/**
 * WP-02 T017-01: the outbound decisions and the cloud-only routes.
 *
 * The point of these tests is coverage rather than behaviour: a tenth outbound target, or a route that depends on a
 * capability nobody listed, has to fail here rather than be discovered on a disconnected machine.
 */

describe('every outbound target has a decision for a local installation', () => {
  it('covers the ten targets the matrix lists, with no extra and none missing', () => {
    expect(OUTBOUND_TARGETS).toHaveLength(10);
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
    // #702: Google sign-in is a hosted capability, so a local installation does not have the call at all.
    expect(LOCAL_OUTBOUND.google_identity.decision).toBe('excluded');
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

describe('the guard that app.ts mounts', () => {
  const mounted = (caps: { console: boolean; publicSite: boolean }) => {
    const app = express();
    app.use(
      '/api',
      profileRouteGuard({
        caps,
        refuse: (res, refusal) =>
          errorResponse(res, 404, 'errors.not_in_this_profile', {
            route: refusal.prefix,
            profile: env.DEPLOYMENT_PROFILE,
            reason: refusal.why,
          }),
      }),
    );
    // Everything the guard lets through answers this, so a refusal is distinguishable from a pass.
    app.use('/api', (_req, res) => res.json({ reached: true }));
    return app;
  };

  it('answers 404 with the profile and the reason for a hosted-only route', async () => {
    const response = await request(mounted({ console: false, publicSite: false })).get('/api/v1/platform/tenants');
    expect(response.status).toBe(404);
    const body = response.body as { message: string; error?: { route?: string; profile?: string; reason?: string } };
    expect(body.message).toBe('errors.not_in_this_profile');
    expect(body.error?.route).toBe('/api/v1/platform');
    expect(body.error?.profile).toBeDefined();
    expect((body.error?.reason ?? '').length).toBeGreaterThan(10);
  });

  it('lets every other route through, and lets the hosted-only ones through when the capability is present', async () => {
    const local = mounted({ console: false, publicSite: false });
    const hosted = mounted({ console: true, publicSite: true });
    expect((await request(local).get('/api/v1/patients')).body).toEqual({ reached: true });
    expect((await request(hosted).get('/api/v1/platform/tenants')).body).toEqual({ reached: true });
    expect((await request(hosted).get('/api/public/leads')).body).toEqual({ reached: true });
  });

  it('refuses with the query string ignored, so a crafted path cannot slip past', async () => {
    const response = await request(mounted({ console: false, publicSite: false })).get('/api/v1/platform?x=/api/v1/patients');
    expect(response.status).toBe(404);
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
