import fs from 'fs';
import path from 'path';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, sameSite, type SeededContext } from '../setup/auth';
import { bustStatus } from '../../src/shared/tenant-status';
import { READ_LIKE_WRITES, isReadLikeWrite } from '../../src/config/tenant-status';
import { msg } from '../setup/i18n';

/**
 * 027 T062 (FR-006, MVP v1.22 §25 P11): every mounted clinic route that changes something is either refused while the
 * organisation is suspended or is one of the listed read-like writes — so a new write route can never forget the rule.
 * The walk is the same one the authentication matrix uses; the check is made against the running application.
 */
type Route = { method: string; path: string };

const appSource = fs.readFileSync(path.resolve(__dirname, '../../src/app.ts'), 'utf8');
const MOUNTS = [...appSource.matchAll(/app\.use\(\s*'([^']+)'/g)].map((m) => m[1]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mountPathOf = (layer: any): string => {
  const matching = MOUNTS.filter((prefix) => typeof layer.match === 'function' && layer.match(prefix));
  return matching.sort((a, b) => a.length - b.length)[0] ?? '';
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const walk = (stack: any[], prefix = ''): Route[] =>
  stack.flatMap((layer) => {
    if (layer.route) {
      const methods = Object.keys(layer.route.methods ?? {}).filter((m) => layer.route.methods[m]);
      const paths: string[] = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      return methods.flatMap((method) => paths.map((p) => ({ method, path: `${prefix}${p}`.replace(/\/+/g, '/').replace(/(.)\/$/, '$1') })));
    }
    if (layer.handle?.stack) return walk(layer.handle.stack, `${prefix}${mountPathOf(layer)}`);
    return [];
  });

/** Public or cookie-guarded routes that never pass through `authenticate` — they have their own rules (tested elsewhere). */
const NOT_AUTHENTICATED = new Set([
  'POST /api/v1/auth/login',
  'POST /api/v1/auth/refresh',
  'POST /api/v1/auth/logout',
  'POST /api/v1/auth/forgot-password',
  'POST /api/v1/auth/reset-password',
  // 079 (#531): the offline reset, for someone who cannot sign in. The recovery code is the credential; a suspended clinic's Owner can still get back
  // into their own machine, which is the point of a way back that does not go through the platform.
  'POST /api/v1/auth/recovery-code',
  // 028: the second step of a sign-in — the challenge token is the credential (set-up / confirm also accept a session).
  'POST /api/v1/auth/factor/verify',
  'POST /api/v1/auth/factor/setup',
  'POST /api/v1/auth/factor/confirm',
  // 028 US8: the support-session exchange - the one-time hand-off code is the credential.
  'POST /api/v1/auth/support-session',
  // 034 (§6 rule 27): the hand-over — its single-use code is the credential, and the sign-in rules apply on redeem.
  'POST /api/v1/auth/handoff/redeem',
  // The hand-over page's confirmation card: the same single-use code asks who it would sign in, and nothing is spent (it was left out of this list
  // when the peek route merged; found by the Phase 6 retest).
  'POST /api/v1/auth/handoff/peek',
  // 035 (§6 rule 29): the clinic chooser — its single-use selection token is the credential.
  'POST /api/v1/auth/choose',
  // 079 WP-04 T132-01: the machine joining has no session yet - the pairing code is its credential, and the exchange refuses a suspended clinic
  // itself, reading the status from the code's organisation. The case that proves it is in tests/devices/pairing.test.ts (mint, suspend, refuse).
  'POST /api/v1/devices/join',
  'POST /api/v1/webhooks/whatsapp',
  'POST /api/v1/webhooks/whatsapp/:endpointToken',
  // 032: the payment gateway's signed callbacks and the sandbox gateway's page.
  'POST /api/v1/webhooks/payments/:provider',
  'POST /api/v1/webhooks/payments/sandbox/pay/:session',
]);

const concrete = (p: string) => p.replace(/:\w+/g, '00000000-0000-4000-8000-000000000000');

describe('tenant status covers every clinic write route', () => {
  let ctx: SeededContext;
  let token: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const router = (app as any).router ?? (app as any)._router;
  const writes = walk(router.stack).filter(
    (r) => !['get', 'head', 'options'].includes(r.method) && !r.path.startsWith('/api/v1/platform') && !r.path.startsWith('/api/public') && !NOT_AUTHENTICATED.has(`${r.method.toUpperCase()} ${r.path}`)
  );

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'suspended' } });
    await bustStatus(ctx.organizationId);
  });
  afterAll(disconnectDb);

  it('finds the write routes', () => {
    expect(writes.length).toBeGreaterThan(100);
  });

  it('lists only read-like writes that exist', () => {
    const existing = new Set(writes.map((r) => `${r.method.toUpperCase()} ${r.path.replace('/api/v1', '')}`));
    existing.add('POST /auth/logout');
    expect(READ_LIKE_WRITES.filter((entry) => !existing.has(entry))).toEqual([]);
  });

  it.each(writes.map((r) => [`${r.method.toUpperCase()} ${r.path}`, r] as [string, Route]))('%s while suspended', async (_label, route) => {
    const readLike = isReadLikeWrite(route.method, route.path.replace('/api/v1', ''));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    // Sent as the application sends it (same-site headers), so a route guarded against cross-site posts reaches its own rules.
    const res = await (request(app) as any)[route.method](concrete(route.path)).set(bearer(token)).set(sameSite()).send({});
    if (readLike) {
      // C2-12: POST /auth/support-session/end answers an ordinary token with its OWN 403 (there is no support session to end) - the walk sends
      // an ordinary Owner token, so that one answer is the route's rule, not the suspension. Any other 403 here is the suspension refusing.
      const ownRefusal = res.status === 403 && res.body?.message === msg('errors.support_session_required');
      if (!ownRefusal) expect(res.status).not.toBe(403);
    } else {
      expect({ route: _label, status: res.status, message: res.body?.message }).toEqual({
        route: _label,
        status: 403,
        message: expect.stringMatching(/read-only/i),
      });
    }
  });
});
