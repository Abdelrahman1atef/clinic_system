import fs from 'fs';
import path from 'path';
import app from '../../src/app';
import { ACCESS_GUARD } from '../../src/middleware/role.middleware';
import { disconnectDb } from '../setup/db';
import { registeredRoutes, type RegisteredRoute } from '../setup/routes';

/**
 * F1 (audit C2-17): the authentication matrix only proves anonymous callers get 401, and the RBAC matrix (tests/rbac/matrix.test.ts) is a
 * hand-kept list - a new authenticated route with no permission guard failed no test. This walk reads every route the app registers, with
 * the handlers a request to it passes through, and requires each one to be either
 *   1. a documented public route (the PUBLIC list of the authentication matrix),
 *   2. guarded: a permission / role gate (`requirePermission`, `requirePermissions`, `requireAnyPermission`, `requireRoles`) is in its chain, or
 *   3. an entry of SELF_SERVICE below, with the reason it takes only a session.
 * A route that is none of the three fails with its name; so does a SELF_SERVICE entry that no longer exists or has gained a guard.
 */
const normalise = (route: string) => route.replace(/\$\{[^}]*\}/g, ':p').replace(/:\w+/g, ':p').replace(/\?.*$/, '').replace(/\/+/g, '/').replace(/(.)\/$/, '$1');
const keyOf = (method: string, route: string) => `${method.toUpperCase()} ${normalise(route)}`;

const readTest = (relative: string) => fs.readFileSync(path.resolve(__dirname, '..', relative), 'utf8');
const sliceOf = (source: string, from: string, to: string) => {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  if (start === -1 || end === -1) throw new Error(`cannot find ${from} ... ${to}`);
  return source.slice(start, end);
};

/** `{ method: 'get', path: '/api/v1/x' }` (plain strings) of the authentication matrix's PUBLIC list. */
const publicRoutes = (): string[] => {
  const block = sliceOf(readTest('architecture/auth-matrix.test.ts'), 'const PUBLIC: Route[] = [', '\n];');
  return [...block.matchAll(/method:\s*'(\w+)',\s*path:\s*'([^']+)'/g)].map((m) => keyOf(m[1], m[2]));
};

/**
 * Authenticated routes that take only a session, each with the reason - none reads or changes clinic data by anyone else's id. The same
 * documented self-service rows the C2 audit lists as "none"; a guarded route needs no entry here and belongs in tests/rbac/matrix.test.ts.
 */
const SELF_SERVICE: Record<string, string> = {
  'GET /api/v1/care-episodes/policy': 'authenticated client bootstrap reads only the strict-mode boolean without any episode data',
  // the signed-in person's own session and account
  'GET /api/v1/auth/status': 'the caller\'s own session: user, modules, banners',
  'GET /api/v1/auth/memberships': 'the caller\'s own clinics (their identity)',
  'POST /api/v1/auth/switch': 'moves the caller to another of their own memberships',
  'POST /api/v1/auth/change-password': 'the caller\'s own password, proved with the current one',
  // 079 (#531): the offline way back in on a clinic's own machine. There is no session to gate it with - the person using it cannot sign in, which is
  // the whole reason it exists - so the recovery code is the credential: a secret file readable by administrators on that machine, rotated on every
  // use, refused on the hosted build, and limited to five attempts an hour.
  'POST /api/v1/auth/recovery-code': 'the installation\'s recovery code is the credential, for someone who cannot sign in: five attempts an hour, local profile only',
  'POST /api/v1/auth/support-session/end': 'ends the caller\'s own support session',
  'PUT /api/v1/users/me/sign-in-email': 'the caller\'s own sign-in e-mail, proved with the password',
  'GET /api/v1/users/me/preferences': 'the caller\'s own preferences',
  'PATCH /api/v1/users/me/preferences': 'the caller\'s own preferences',
  'GET /api/v1/users/me/document-assets': 'the caller\'s own reusable provider document assets',
  'PUT /api/v1/users/me/document-assets/:p': 'the caller\'s own reusable provider document asset, validated by the service',
  'DELETE /api/v1/users/me/document-assets/:p': 'removes the caller\'s own reusable provider document asset',
  'GET /api/v1/users/me/factor': 'the caller\'s own second-factor state',
  'DELETE /api/v1/users/me/factor': 'removes the caller\'s own second factor, re-proved by the service',
  'POST /api/v1/users/me/factor/recovery-codes': 'the caller\'s own recovery codes, re-proved by the service',
  'GET /api/v1/users/me/alerts': 'the bell: each source filters by the caller\'s own grants',
  'POST /api/v1/users/me/avatar': 'the caller\'s own photo (Users Write uploads anyone\'s on another route)',
  // read by every member of the clinic (organisation-scoped; never another clinic's)
  'GET /api/v1/users/:p/avatar': 'a colleague\'s photo - every member of the clinic reads it, 404 without one',
  'GET /api/v1/organizations/:p/logo': 'the clinic\'s logo - every member reads it, 404 without one',
  'GET /api/v1/specialties/mine': 'the specialties the caller\'s own clinic holds',
  'GET /api/v1/notifications': 'the caller\'s own stored notifications',
  'PUT /api/v1/notifications/read-all': 'marks the caller\'s own notifications read',
  'PUT /api/v1/notifications/:p/read': 'marks one of the caller\'s own notifications read (another\'s is 404)',
  // 079 WP-14 T092-03: the caller's own preferences, self-service for the same reason the rest of the module is.
  'GET /api/v1/notifications/preferences': 'the caller\'s own preference rows, and the fixed types with their reason',
  'PUT /api/v1/notifications/preferences/:p': 'sets the caller\'s own preference for one type; a non-switchable type is refused by the service',
  'POST /api/v1/announcements/:p/dismiss': 'the caller dismisses an announcement for themselves',
  // the browser reporting itself
  'POST /api/v1/client-errors': 'the app\'s own crash report; written to the log only, rate-limited',
  'POST /api/v1/report-events': 'the print / export notice of a report the caller just rendered; audited by the service',
};

const isClinicRoute = (r: RegisteredRoute) => !r.path.startsWith('/api/v1/platform') && !r.path.startsWith('/api/public');
const isGuarded = (r: RegisteredRoute) => r.handlers.some((h) => (h as unknown as Record<symbol, unknown>)[ACCESS_GUARD] === true);

describe('route guards (audit C2-17)', () => {
  const discovered = registeredRoutes(app).filter(isClinicRoute);
  const open = new Set(publicRoutes());
  const byKey = new Map(discovered.map((r) => [keyOf(r.method, r.path), r]));

  afterAll(disconnectDb);

  it('reads what it checks against', () => {
    expect(open.size).toBeGreaterThanOrEqual(10);
    expect(discovered.length).toBeGreaterThan(300);
    // the walk really sees gates: the patient list is guarded, the public login is not
    expect(isGuarded(byKey.get('GET /api/v1/patients') as RegisteredRoute)).toBe(true);
    expect(isGuarded(byKey.get('POST /api/v1/auth/login') as RegisteredRoute)).toBe(false);
  });

  it('puts a permission or role gate in front of every route that is not public or documented self-service', () => {
    const unguarded = [...byKey.entries()]
      .filter(([k, r]) => !open.has(k) && !(k in SELF_SERVICE) && !isGuarded(r))
      .map(([k]) => k)
      .sort();
    expect(unguarded).toEqual([]);
  });

  it('keeps no self-service entry that is stale, guarded after all, or without a reason', () => {
    const stale = Object.keys(SELF_SERVICE).filter((k) => !byKey.has(k));
    const guarded = Object.keys(SELF_SERVICE).filter((k) => byKey.has(k) && isGuarded(byKey.get(k) as RegisteredRoute));
    const unexplained = Object.entries(SELF_SERVICE).filter(([, reason]) => reason.trim().length < 10).map(([k]) => k);
    expect({ stale, guarded, unexplained }).toEqual({ stale: [], guarded: [], unexplained: [] });
  });
});
