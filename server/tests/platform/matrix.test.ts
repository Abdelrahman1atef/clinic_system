import request from 'supertest';
import type { PlatformRole } from '@prisma/client';
import type { Router } from 'express';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';
import { ALL_ROLES as ALL, CONTRACT, PLATFORM_ROUTES, UNKNOWN, type PlatformRoute } from './routes.fixture';
import { PLATFORM_PERMISSION_MATRIX, PLATFORM_ROLES, PLATFORM_PERMISSION_KEYS } from '../../src/config/platform-permissions';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import platformRouter from '../../src/platform.router';
import platformAuthRoutes from '../../src/modules/platform-auth/platform-auth.routes';
import platformAdminRoutes from '../../src/modules/platform-admin/platform-admin.routes';
import platformAuditRoutes from '../../src/modules/platform-audit/platform-audit.routes';
import { platformChannelRoutes } from '../../src/modules/channel/channel.routes';
import platformSupportRoutes from '../../src/modules/platform-support/platform-support.routes';
import supportSessionRoutes from '../../src/modules/support-session/support-session.routes';
import platformHealthRoutes from '../../src/modules/platform-health/platform-health.routes';
import platformSettingsRoutes from '../../src/modules/platform-settings/platform-settings.routes';
import planRoutes from '../../src/modules/plan/plan.routes';
import limitRoutes from '../../src/modules/limit/limit.routes';
import featureFlagRoutes from '../../src/modules/feature-flag/feature-flag.routes';
import specialtyRoutes from '../../src/modules/specialty/specialty.routes';
import leadRoutes from '../../src/modules/lead/lead.routes';
import announcementRoutes from '../../src/modules/announcement/announcement.routes';
import platformTenantRoutes from '../../src/modules/platform-tenant/platform-tenant.routes';
import platformBillingRoutes from '../../src/modules/platform-billing/platform-billing.routes';
import platformLifecycleRoutes from '../../src/modules/platform-lifecycle/platform-lifecycle.routes';
import platformInstallationRoutes from '../../src/modules/platform-installation/platform-installation.routes';

/**
 * 027 T036 (FR-023, contracts/platform-matrix.md, MVP v1.22 §25): the platform permission matrix replayed against
 * every platform route, role by role — a 403 `errors.platform_forbidden` for a role without the key, anything but a
 * 401/403 for a role with it. The expected table below is written out independently of `config/platform-permissions.ts`
 * (a fixture of the contract), and every route of every platform router must be listed in PLATFORM_ROUTES.
 */

/** Routers mounted under the platform router, by prefix — a router missing here fails the completeness test. */
const ROUTERS: Array<[string, Router]> = [['/auth', platformAuthRoutes], ['/admins', platformAdminRoutes], ['/audit-logs', platformAuditRoutes], ['', platformChannelRoutes], ['', platformSupportRoutes], ['', supportSessionRoutes], ['', platformHealthRoutes], ['', planRoutes], ['', limitRoutes], ['', featureFlagRoutes], ['', specialtyRoutes], ['', leadRoutes], ['', announcementRoutes], ['', platformSettingsRoutes], ['', platformBillingRoutes], ['', platformLifecycleRoutes], ['', platformTenantRoutes], ['', platformInstallationRoutes]];

/** The routes with a platform token that each router declares (the sign-in ones, with no token, are exempt). */
const SIGN_IN_ROUTES = new Set(['POST /auth/login', 'POST /auth/factor/setup', 'POST /auth/factor/confirm', 'POST /auth/factor/verify', 'POST /auth/refresh', 'POST /auth/logout', 'POST /auth/accept-invite']);

const routesOf = (prefix: string, router: Router): string[] =>
  (router as unknown as { stack: Array<{ route?: { path: string; methods: Record<string, boolean> } }> }).stack
    .filter((layer) => layer.route)
    .flatMap((layer) =>
      Object.keys(layer.route!.methods)
        .filter((m) => layer.route!.methods[m])
        .map((m) => `${m.toUpperCase()} ${prefix}${layer.route!.path === '/' ? '' : layer.route!.path}`)
    );

const normalise = (route: string): string =>
  route.replace(UNKNOWN, ':id').replace('/staff/:id', '/staff/:userId').replace(/\/users\/[0-9a-f-]{36}\/factor-reset$/, '/users/:userId/factor-reset').replace('/queues/messages', '/queues/:name').replace(/\?.*$/, '').replace(/\/channels\/(whatsapp|sms|email)/, '/channels/:channel').replace(/\/limits\/[a-z_]+$/, '/limits/:limit').replace(/\/features\/[a-z0-9.]+$/, '/features/:key').replace(/\/feature-flags\/[a-z0-9.]+$/, '/feature-flags/:key').replace(/\/domains\/[0-9a-f-]{36}\/disable$/, '/domains/:domainId/disable');

describe('platform permission matrix', () => {
  const sessions = {} as Record<PlatformRole, PlatformSessionInfo>;

  beforeAll(async () => {
    setLimitOverride('platform-signin', 10_000);
    await resetDb();
    for (const role of ALL) sessions[role] = await platformSignIn(app, await createAdmin({ role }));
  });
  afterAll(async () => {
    setLimitOverride('platform-signin', undefined);
    await disconnectDb();
  });

  it('the configured matrix equals the contract', () => {
    expect([...PLATFORM_ROLES].sort()).toEqual([...ALL].sort());
    expect([...PLATFORM_PERMISSION_KEYS].sort()).toEqual(Object.keys(CONTRACT).sort());
    for (const key of PLATFORM_PERMISSION_KEYS) {
      const holders = PLATFORM_ROLES.filter((role) => PLATFORM_PERMISSION_MATRIX[role].includes(key));
      expect({ key, holders: holders.sort() }).toEqual({ key, holders: [...CONTRACT[key]].sort() });
    }
  });

  it('lists every route of every platform router', () => {
    const declared = ROUTERS.flatMap(([prefix, router]) => routesOf(prefix, router));
    const listed = new Set(PLATFORM_ROUTES.map((r) => `${r.method.toUpperCase()} ${normalise(r.path)}`));
    const missing = declared.filter((route) => !SIGN_IN_ROUTES.has(route) && !listed.has(route));
    expect(missing).toEqual([]);
    expect([...listed].filter((route) => !declared.includes(route))).toEqual([]);
  });

  it('mounts exactly the routers listed here', () => {
    // Three layers for the allowed-address gate, the platform audit and the per-clinic scope (028), then one per router.
    const layers = (platformRouter as unknown as { stack: unknown[] }).stack.length;
    expect(layers).toBe(3 + ROUTERS.length);
  });

  describe.each(ALL)('%s', (role) => {
    it.each(PLATFORM_ROUTES.map((r) => [`${r.method.toUpperCase()} ${r.path.replace(UNKNOWN, ':id')}`, r] as [string, PlatformRoute]))('%s', async (_name, route) => {
      const session = sessions[role];
      if (route.stepUp) await stepUp(app, session);
      const call = request(app)[route.method](`${PLATFORM_API}${route.path}`).set(platformBearer(session.token));
      const res = route.body ? await call.send(route.body) : await call;
      const allowed = route.key === null || CONTRACT[route.key].includes(role);
      if (allowed) {
        // "Anything but a 401/403" cannot tell "allowed and answered" from "allowed and crashed", and #60 was exactly
        // that: a bodyless POST to /auth/passkey/options threw in the controller and the matrix read the 500 as a pass.
        // The ceiling, not a success code, because a route that needs a body legitimately answers 400 to an empty POST.
        expect(res.status).toBeLessThan(500);
        if (route.reached) expect(route.reached).toContain(res.status);
        else expect([401, 403]).not.toContain(res.status);
      } else {
        expect(res.status).toBe(403);
        expect(res.body.message).toMatch(/role does not allow/i);
      }
    });
  });

  it('answers a bodyless passkey step without a 5xx (#60)', async () => {
    // A signed-in platform session and no body at all. `req.body` is then undefined, and `validatePasskeyOptions` accepts
    // a request that sends no token, so nothing but the controller stood between the empty POST and a 500.
    const session = sessions[ALL[0]];
    for (const path of ['/auth/passkey/options', '/auth/passkey/verify']) {
      const res = await request(app).post(`${PLATFORM_API}${path}`).set(platformBearer(session.token));
      if (res.status >= 500) throw new Error(`${path} answered ${res.status} to a bodyless POST`);
      expect(res.status).toBeLessThan(500);
    }
  });

  it('refuses a missing step-up before reaching the controller, for every role that has the permission', async () => {
    const owner = sessions.platform_owner;
    const res = await request(app).post(`${PLATFORM_API}/admins`).set(platformBearer((await platformSignIn(app, owner.admin)).token)).send({});
    expect(res.status).toBe(403);
    // #694: the gate stays and asks for the password instead of a code; the machine-readable code on the error is what the console keys on.
    expect(res.body.error.code).toBe('step_up_required');
  });
});
