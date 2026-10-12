import request from 'supertest';
import type { PlatformRole } from '@prisma/client';
import type { Router } from 'express';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';
import { PLATFORM_PERMISSION_MATRIX, PLATFORM_ROLES, PLATFORM_PERMISSION_KEYS } from '../../src/config/platform-permissions';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import platformRouter from '../../src/platform.router';
import platformAuthRoutes from '../../src/modules/platform-auth/platform-auth.routes';
import platformAdminRoutes from '../../src/modules/platform-admin/platform-admin.routes';

/**
 * 027 T036 (FR-023, contracts/platform-matrix.md, MVP v1.22 §25): the platform permission matrix replayed against
 * every platform route, role by role — a 403 `errors.platform_forbidden` for a role without the key, anything but a
 * 401/403 for a role with it. The expected table below is written out independently of `config/platform-permissions.ts`
 * (a fixture of the contract), and every route of every platform router must be listed in PLATFORM_ROUTES.
 */
const ALL: PlatformRole[] = ['platform_owner', 'platform_support', 'platform_finance', 'platform_viewer'];

/** contracts/platform-matrix.md, row by row. */
const CONTRACT: Record<string, PlatformRole[]> = {
  'overview:read': ALL,
  'tenants:read': ALL,
  'tenants:export': ['platform_owner', 'platform_support', 'platform_finance'],
  'tenants:create': ['platform_owner', 'platform_support'],
  'tenants:update': ['platform_owner', 'platform_support'],
  'tenants:plan': ['platform_owner', 'platform_finance'],
  'tenants:suspend': ['platform_owner', 'platform_support', 'platform_finance'],
  'tenants:cancel': ['platform_owner'],
  'channels:write': ['platform_owner'],
  'channels:verify': ['platform_owner', 'platform_support'],
  'support:act': ['platform_owner', 'platform_support'],
  'health:read': ALL,
  'queues:retry': ['platform_owner', 'platform_support'],
  'audit:read': ['platform_owner', 'platform_support'],
  'audit:export': ['platform_owner'],
  'admins:manage': ['platform_owner'],
};

interface PlatformRoute {
  method: 'get' | 'post' | 'patch' | 'put' | 'delete';
  /** Path under /api/v1/platform; `:id` is replaced by an unknown UUID. */
  path: string;
  /** The permission key, or null for the signed-in administrator's own account (every role). */
  key: keyof typeof CONTRACT | null;
  stepUp?: boolean;
  body?: object;
  /** Statuses that prove the route was reached (default: anything but 401/403) — the step-up route answers 401 to a wrong code. */
  reached?: number[];
}

const UNKNOWN = '00000000-0000-4000-8000-0000000000aa';

/** Every route of the platform realm that needs a platform token (the sign-in routes have no role to check). */
export const PLATFORM_ROUTES: PlatformRoute[] = [
  { method: 'get', path: '/auth/me', key: null },
  { method: 'post', path: '/auth/step-up', key: null, body: { code: '000000' }, reached: [401] },
  { method: 'post', path: '/auth/change-password', key: null, stepUp: true, body: {} },
  { method: 'post', path: '/auth/recovery-codes', key: null, stepUp: true },
  { method: 'get', path: '/admins', key: 'admins:manage' },
  { method: 'post', path: '/admins', key: 'admins:manage', stepUp: true, body: {} },
  { method: 'patch', path: `/admins/${UNKNOWN}`, key: 'admins:manage', stepUp: true, body: { role: 'platform_viewer' } },
  { method: 'post', path: `/admins/${UNKNOWN}/reset-factor`, key: 'admins:manage', stepUp: true },
];

/** Routers mounted under the platform router, by prefix — a router missing here fails the completeness test. */
const ROUTERS: Record<string, Router> = { '/auth': platformAuthRoutes, '/admins': platformAdminRoutes };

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

const normalise = (route: string): string => route.replace(UNKNOWN, ':id');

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
    const declared = Object.entries(ROUTERS).flatMap(([prefix, router]) => routesOf(prefix, router));
    const listed = new Set(PLATFORM_ROUTES.map((r) => `${r.method.toUpperCase()} ${normalise(r.path)}`));
    const missing = declared.filter((route) => !SIGN_IN_ROUTES.has(route) && !listed.has(route));
    expect(missing).toEqual([]);
    expect([...listed].filter((route) => !declared.includes(route))).toEqual([]);
  });

  it('mounts exactly the routers listed here', () => {
    // One layer for the allowed-address gate, then one per router.
    const layers = (platformRouter as unknown as { stack: unknown[] }).stack.length;
    expect(layers).toBe(1 + Object.keys(ROUTERS).length);
  });

  describe.each(ALL)('%s', (role) => {
    it.each(PLATFORM_ROUTES.map((r) => [`${r.method.toUpperCase()} ${normalise(r.path)}`, r] as [string, PlatformRoute]))('%s', async (_name, route) => {
      const session = sessions[role];
      if (route.stepUp) await stepUp(app, session);
      const call = request(app)[route.method](`${PLATFORM_API}${route.path}`).set(platformBearer(session.token));
      const res = route.body ? await call.send(route.body) : await call;
      const allowed = route.key === null || CONTRACT[route.key].includes(role);
      if (allowed) {
        if (route.reached) expect(route.reached).toContain(res.status);
        else expect([401, 403]).not.toContain(res.status);
      } else {
        expect(res.status).toBe(403);
        expect(res.body.message).toMatch(/role does not allow/i);
      }
    });
  });

  it('refuses a missing step-up before reaching the controller, for every role that has the permission', async () => {
    const owner = sessions.platform_owner;
    const res = await request(app).post(`${PLATFORM_API}/admins`).set(platformBearer((await platformSignIn(app, owner.admin)).token)).send({});
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/code/i);
  });
});
