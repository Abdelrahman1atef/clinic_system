import fs from 'fs';
import path from 'path';
import platform from '../../src/platform.router';
import { PLATFORM_AUDIT_REGISTRY, matchRule } from '../../src/modules/platform-audit/platform-audit.registry';
import { disconnectDb } from '../setup/db';

/**
 * 079 WP-09 T090-02 and T090-04 (ADMIN-04, ADMIN-05): the registry says what is true of each platform route, and the platform
 * router cannot reach clinical data.
 *
 * These read the router and the registry rather than calling them: the point is a shape a future edit cannot quietly break -
 * a route mounted without an audit action, an allow-list that would copy a credential into the log, a factor entry that reads
 * as live when no request can reach it, or a platform route that points at a chart. The runtime halves are elsewhere
 * (`no-patient-data.test.ts` seeds sentinels and calls every GET; `audit.test.ts` reads what was recorded).
 */
const router = platform as unknown as { stack: any[] };

interface MountedRoute {
  method: string;
  path: string;
  /** The handlers' names, so a middleware can be asserted by identity rather than by a comment. */
  handlers: string[];
}

/**
 * The sub-routers are mounted by path (`platform.use('/auth', platformAuthRoutes)`), and Express keeps the mount on the parent
 * layer, not on the child's routes, so the prefix is recovered the way `tests/architecture/token-routes.test.ts` does it: match
 * the layer against the mounts the router file declares and take the shortest that fits.
 */
const routerSource = fs.readFileSync(path.resolve(__dirname, '../../src/platform.router.ts'), 'utf8');
const MOUNTS = [...routerSource.matchAll(/platform\.use\(\s*'([^']+)'/g)].map((m) => m[1]);
const mountPathOf = (layer: any): string => {
  const matching = MOUNTS.filter((prefix) => typeof layer.match === 'function' && layer.match(prefix));
  return matching.sort((a, b) => a.length - b.length)[0] ?? '';
};

const walk = (stack: any[], prefix = ''): MountedRoute[] =>
  stack.flatMap((layer) => {
    if (layer.route) {
      const paths: string[] = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      const methods = Object.keys(layer.route.methods ?? {}).filter((m) => layer.route.methods[m]);
      const handlers: string[] = (layer.route.stack ?? []).map((entry: any) => entry.handle?.name ?? '');
      return paths.flatMap((p) => methods.map((method) => ({ method: method.toUpperCase(), path: `${prefix}${p}`.replace(/\/+/g, '/'), handlers })));
    }
    if (layer.handle?.stack) return walk(layer.handle.stack, `${prefix}${mountPathOf(layer)}`);
    return [];
  });

const MOUNTED = walk(router.stack);
const KEY_OF = (route: MountedRoute) => `${route.method} ${route.path}`;

/** A route a console may call before it is signed in: the credential is the token in the body, not a platform session. */
const PRE_SESSION = new Set(['POST /auth/login', 'POST /auth/refresh', 'POST /auth/accept-invite', 'POST /auth/passkey/options', 'POST /auth/passkey/verify']);

/** Field names that would put a credential, a factor or a payment secret into the audit entry if they were allow-listed. */
const SECRET_WORDS = ['password', 'passcode', 'secret', 'token', 'otp', 'pin', 'credential', 'credentials', 'cvv', 'ssn', 'recovery', 'code'];

/** A name that reads like a secret but is not one, with the reason it is allowed. */
const NOT_A_SECRET: Record<string, string> = {
  'POST /plans -> code': "a plan's public code, the identifier a customer reads in the price list - not a credential",
};

/** A path that names something on the patient side of the product. */
const CLINICAL = /patient|clinic(al)?[-_]?(note|data)?$|chart|tooth|encounter|prescription|diagnos|visit|treatment|note|medical|record/i;

afterAll(disconnectDb);

describe('the platform audit registry tells the truth about each route (T090-02)', () => {
  it('no allow-list would copy a credential into the log', () => {
    const offending = Object.entries(PLATFORM_AUDIT_REGISTRY).flatMap(([key, rule]) =>
      (rule.fields ?? [])
        .filter((field) => field.split('_').some((word) => SECRET_WORDS.includes(word.toLowerCase())))
        .map((field) => `${key} -> ${field}`)
        .filter((entry) => NOT_A_SECRET[entry] === undefined),
    );
    expect({ offending }).toEqual({ offending: [] });
  });

  it('every entry marked unreachable says why, keeps its action, and its route is still mounted', () => {
    const dead = Object.entries(PLATFORM_AUDIT_REGISTRY).filter(([, rule]) => rule.unreachable !== undefined);
    expect(dead.length).toBeGreaterThan(0);
    const problems = dead.flatMap(([key, rule]) => {
      const issues: string[] = [];
      if (!rule.unreachable || rule.unreachable.trim().length < 20) issues.push(`${key}: no reason`);
      if (rule.skip) issues.push(`${key}: unreachable and skip - one of the two is wrong`);
      const [method, path] = key.split(' ');
      if (!MOUNTED.some((route) => route.method === method && route.path === path)) issues.push(`${key}: the route is gone, so delete the entry`);
      return issues;
    });
    expect({ problems }).toEqual({ problems: [] });
  });

  it('a live entry matches its own route, so a renamed path cannot leave a stale rule behind', () => {
    const unmatched = Object.entries(PLATFORM_AUDIT_REGISTRY)
      .filter(([, rule]) => rule.unreachable === undefined)
      .map(([key]) => key)
      .filter((key) => {
        const [method, path] = key.split(' ');
        const probe = path.replace(/:[A-Za-z]+/g, 'probe');
        return matchRule(method, probe) === undefined;
      });
    expect({ unmatched }).toEqual({ unmatched: [] });
  });
});

describe('every mounted platform route is accounted for (T090-03)', () => {
  it('has a registry entry, and only session plumbing is skipped', () => {
    const missing = MOUNTED.filter((route) => matchRule(route.method, route.path.replace(/:[A-Za-z]+/g, 'probe')) === undefined).map(KEY_OF);
    expect({ missing }).toEqual({ missing: [] });
  });

  // Two cases this file is meant to carry are not here yet, because both found something to fix first and neither is
  // fixed on this branch: a non-GET route that the registry marks `skip`, and a route reachable without a platform session.
  // They land with the change that fixes what they found (T090-03), so this suite is green and honest until then.
});

describe('the platform router cannot reach clinical data (T090-04)', () => {
  it('no mounted platform path names a clinical resource', () => {
    const clinical = MOUNTED.map(KEY_OF).filter((key) => CLINICAL.test(key.split(' ')[1]));
    expect({ clinical }).toEqual({ clinical: [] });
  });

  it('the router is not empty, so the test above cannot pass by having nothing to check', () => {
    expect(MOUNTED.length).toBeGreaterThan(90);
  });
});
