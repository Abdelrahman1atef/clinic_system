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

const walk = (stack: any[], prefix = '', inherited: string[] = []): MountedRoute[] => {
  const found: MountedRoute[] = [];
  // A router-level `use` is not a handler on the route it protects - it is a layer that ran before it in the same stack. Carrying those names
  // forward is what lets the cases below see `router.use(authenticatePlatform, ...)`, which is how four of the platform routers are guarded.
  let carried = [...inherited];
  for (const layer of stack) {
    if (layer.route) {
      const paths: string[] = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      const methods = Object.keys(layer.route.methods ?? {}).filter((m) => layer.route.methods[m]);
      const handlers: string[] = [...carried, ...(layer.route.stack ?? []).map((entry: any) => entry.handle?.name ?? '')];
      for (const p of paths) for (const method of methods) found.push({ method: method.toUpperCase(), path: `${prefix}${p}`.replace(/\/+/g, '/'), handlers });
      continue;
    }
    if (layer.handle?.stack) {
      found.push(...walk(layer.handle.stack, `${prefix}${mountPathOf(layer)}`, carried));
      continue;
    }
    const name = layer.handle?.name ?? layer.name;
    if (name && name !== 'router' && name !== 'bound dispatch' && name !== 'query') carried = [...carried, name];
  }
  return found;
};

/**
 * T090-03: the platform actions that change what a clinic may do, take money, or reset someone's identity. A reader can check this list against
 * that sentence; the case below checks the routes against the list.
 */
const STEP_UP_REQUIRED = new Set([
  'admin.reset_factor', 'admin.invite', 'admin.update',
  'auth.change_password', 'auth.recovery_codes', 'auth.passkey_remove',
  'billing.refund', 'billing.change_plan', 'billing.retry', 'billing.bank_transfer', 'billing.mark_paid', 'billing.void',
  'billing.resend', 'billing.einvoice_retry',
  'identity.factor_reset', 'lead.erase',
  'lifecycle.deletion_schedule', 'lifecycle.deletion_cancel', 'lifecycle.domain_disable',
  'plan.create', 'plan.update', 'plan.retire', 'plan.unretire', 'plan.delete',
  'staff.factor_reset', 'support.reset_link', 'support.unlock', 'support.revoke_sessions',
  'tenant.activate', 'tenant.cancel', 'tenant.suspend', 'tenant.reactivate', 'tenant.plan',
  'tenant.limit_override', 'tenant.limit_override_remove', 'tenant.feature_override', 'tenant.feature_override_remove',
  'tenant.extend_trial',
]);

/**
 * The financial actions that are **not** behind a step-up today, with where that is recorded. `billing.refund` is guarded and
 * `billing.mark_paid`, `billing.void` and `billing.change_plan` are not, which is the inconsistency issue #809 names: the list is here so the
 * case still fails for a *new* unguarded action, and so the hole is visible rather than excused by a vaguer rule.
 */
const STEP_UP_GAP: Record<string, string> = {
  'billing.change_plan': '#809',
  'billing.retry': '#809',
  'billing.bank_transfer': '#809',
  'billing.mark_paid': '#809',
  'billing.void': '#809',
  'billing.resend': '#809',
  'billing.einvoice_retry': '#809',
  'tenant.extend_trial': '#809',
};

const MOUNTED = walk(router.stack);
const KEY_OF = (route: MountedRoute) => `${route.method} ${route.path}`;

/**
 * Routes a console may call before it is signed in: the credential is a token in the body, a cookie, or nothing at all.
 *
 * `POST /auth/logout` is here because requiring a session to end one would be wrong - it reads the cookie and clears it
 * (`platform-auth.controller.ts:79-83`). The three `factor` routes are here because they are unreachable (see the registry's `unreachable`
 * entries) and the session they would need is a challenge token no sign-in mints.
 */
const PRE_SESSION = new Set([
  'POST /auth/login', 'POST /auth/refresh', 'POST /auth/logout', 'POST /auth/accept-invite',
  'POST /auth/passkey/options', 'POST /auth/passkey/verify',
  'POST /auth/factor/setup', 'POST /auth/factor/confirm', 'POST /auth/factor/verify',
]);

/**
 * A mutation nobody is audited for, with the reason it is plumbing rather than an operator's act. A token rotation and two WebAuthn ceremony
 * option reads change no record; the ceremonies themselves (`POST /auth/passkeys`, `POST /auth/passkey/verify`) are audited.
 */
const PLUMBING: Record<string, string> = {
  'POST /auth/refresh': 'rotates the session token; the sign-in it continues is already recorded as auth.login',
  'POST /auth/passkey/options': 'reads the challenge a ceremony needs; nothing is written and nothing is decided',
  'POST /auth/passkeys/options': 'reads the registration challenge; the registration itself is auth.passkey_add',
};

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

  it('a skipped route is never a mutation, apart from the plumbing named with its reason', () => {
    const skippedWrites = MOUNTED.filter((route) => {
      const match = matchRule(route.method, route.path.replace(/:[A-Za-z]+/g, 'probe'));
      return match?.rule.skip && route.method !== 'GET';
    }).map(KEY_OF);
    const unexplained = skippedWrites.filter((key) => PLUMBING[key] === undefined);
    expect({ unexplained }).toEqual({ unexplained: [] });
    // And the list is not stale: every entry still describes a route the registry actually skips.
    const stale = Object.keys(PLUMBING).filter((key) => !skippedWrites.includes(key));
    expect({ stale }).toEqual({ stale: [] });
  });

  it('the pre-session routes are the only ones reachable without a platform session', () => {
    const unauthenticated = MOUNTED.filter((route) => !PRE_SESSION.has(KEY_OF(route)) && !route.handlers.includes('authenticatePlatform')).map(KEY_OF);
    expect({ unauthenticated }).toEqual({ unauthenticated: [] });
    // And the pre-session list is not a way to excuse a route that quietly lost its guard: each entry still exists.
    const missing = [...PRE_SESSION].filter((key) => !MOUNTED.some((route) => KEY_OF(route) === key));
    expect({ missing }).toEqual({ missing: [] });
  });

  it('every destructive, financial and identity-resetting route demands a step-up', () => {
    const unguarded = MOUNTED.filter((route) => {
      const match = matchRule(route.method, route.path.replace(/:[A-Za-z]+/g, 'probe'));
      if (!match || !STEP_UP_REQUIRED.has(match.rule.action)) return false;
      return !route.handlers.includes('requireStepUp');
    }).map((route) => matchRule(route.method, route.path.replace(/:[A-Za-z]+/g, 'probe'))?.rule.action as string);

    // The gap is named rather than absorbed: these eight are financial and are not guarded today (issue #809). Listing them keeps the case
    // meaningful - it still fails for a *new* unguarded action - while making the existing hole visible instead of pretending it is a rule.
    const unexplained = unguarded.filter((action) => STEP_UP_GAP[action] === undefined);
    expect({ unexplained }).toEqual({ unexplained: [] });
    // And the gap list cannot rot: every entry still describes an action that exists and still lacks its step-up.
    const stale = Object.keys(STEP_UP_GAP).filter((action) => !unguarded.includes(action));
    expect({ stale }).toEqual({ stale: [] });
  });

  it('the actions it holds to a step-up are the destructive, financial and identity-resetting ones', () => {
    // The list is written out so a reader can check it against the sentence rather than against the code it guards.
    expect([...STEP_UP_REQUIRED].sort()).toEqual([
      'admin.reset_factor', 'admin.invite', 'admin.update',
      'auth.change_password', 'auth.recovery_codes', 'auth.passkey_remove',
      'billing.refund', 'billing.change_plan', 'billing.retry', 'billing.bank_transfer', 'billing.mark_paid', 'billing.void',
      'billing.resend', 'billing.einvoice_retry',
      'identity.factor_reset', 'lead.erase',
      'lifecycle.deletion_schedule', 'lifecycle.deletion_cancel', 'lifecycle.domain_disable',
      'plan.create', 'plan.update', 'plan.retire', 'plan.unretire', 'plan.delete',
      'staff.factor_reset', 'support.reset_link', 'support.unlock', 'support.revoke_sessions',
      'tenant.activate', 'tenant.cancel', 'tenant.suspend', 'tenant.reactivate', 'tenant.plan',
      'tenant.limit_override', 'tenant.limit_override_remove', 'tenant.feature_override', 'tenant.feature_override_remove',
      'tenant.extend_trial',
    ].sort());
  });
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
