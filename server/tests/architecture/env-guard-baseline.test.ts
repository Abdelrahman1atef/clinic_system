import fs from 'fs';
import path from 'path';
import { capabilitiesOf } from '../../src/config/env';
import { BASE_ENV, LOCAL_ENV, reachableCases, sellerCases, handBuiltOnlyCases, neverCase } from './env-guard-cases';

/**
 * WP-02 T016-01: the deployment profile and the guard baseline.
 *
 * Every case here is a **complete environment passed to a fresh start of `config/env.ts`**, not a hand-built
 * configuration object. That distinction is the whole test: `optional()` fills a default and `||` normalises an empty
 * string, so a plain object can hold states a start-up cannot be in, and a refusal that only such an object produces is
 * not a refusal a clinic will ever see. The baseline records those separately (`hand-built-only`) instead of counting
 * them as reachable.
 *
 * The comparison is a set in **both directions**, because each guard throws on its first failure: a run that stopped at
 * the first refusal would hold one entry and detect nothing.
 */

type FixtureEntry = {
  settings: string[];
  line: string;
  reason: string;
  class: 'reachable' | 'unbootable-only' | 'hand-built-only' | 'never';
  measured: boolean;
  message: string | null;
  actual_at_startup?: string | null;
};

const fixture: { counts: Record<string, number>; refusals: FixtureEntry[] } = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, 'env-guard-baseline.json'), 'utf8'),
);

const ofClass = (name: FixtureEntry['class']) => fixture.refusals.filter((entry) => entry.class === name);

/**
 * Start the configuration module against a real environment and return the message it refused with, or null when it
 * started. `jest.resetModules()` is what makes the import-time guard run again for the next case.
 */
const startUp = (env: Record<string, string>): string | null => {
  const saved = { ...process.env };
  jest.resetModules();
  try {
    for (const [name, value] of Object.entries({ ...BASE_ENV, ...env })) process.env[name] = value;
    require('../../src/config/env');
    return null;
  } catch (error: any) {
    return error?.message ?? String(error);
  } finally {
    process.env = saved;
  }
};

/** The module as parsed from the valid hosted base, for assertions that need a real configuration object. */
const parsed = (): { env: any; assertProductionSecretsAreSafe: (vars: any) => void } => {
  const saved = { ...process.env };
  jest.resetModules();
  try {
    for (const [name, value] of Object.entries(BASE_ENV)) process.env[name] = value;
    return require('../../src/config/env');
  } finally {
    process.env = saved;
  }
};

describe('the deployment profile derives its capabilities in one place', () => {
  it('hosted has the console, the public site, e-invoicing and an external heartbeat', () => {
    expect(capabilitiesOf({ DEPLOYMENT_PROFILE: 'hosted', LOCAL_CONSOLE_ENABLED: false })).toEqual({
      console: true,
      publicSite: true,
      einvoicing: true,
      heartbeat: 'external',
    });
  });

  it('local has none of them and a heartbeat file', () => {
    expect(capabilitiesOf({ DEPLOYMENT_PROFILE: 'local', LOCAL_CONSOLE_ENABLED: false })).toEqual({
      console: false,
      publicSite: false,
      einvoicing: false,
      heartbeat: 'file',
    });
  });

  it('local with the console forced on gets the console and nothing else', () => {
    expect(capabilitiesOf({ DEPLOYMENT_PROFILE: 'local', LOCAL_CONSOLE_ENABLED: true })).toEqual({
      console: true,
      publicSite: false,
      einvoicing: false,
      heartbeat: 'file',
    });
  });
});

describe('the hosted guard baseline, measured from a real start-up', () => {
  it('a valid hosted environment starts with no refusal at all', () => {
    expect(startUp(BASE_ENV)).toBeNull();
  });

  it('refuses exactly the fixture\'s reachable entries, set for set, in both directions', () => {
    const expected = ofClass('reachable');
    // #177: the seller-identity cases are reachable now, so they belong in the reachable set alongside the rest.
    const cases = [...reachableCases, ...sellerCases];
    expect(cases.map((c) => c.reason).sort()).toEqual(expected.map((entry) => entry.reason).sort());

    const fired = cases.map((c) => ({ reason: c.reason, message: startUp(c.env) }));

    for (const entry of expected) {
      const got = fired.find((f) => f.reason === entry.reason);
      expect({ reason: entry.reason, message: got?.message }).toEqual({ reason: entry.reason, message: entry.message });
    }

    const firedMessages = new Set(fired.map((f) => f.message));
    const expectedMessages = new Set(expected.map((entry) => entry.message));
    // Added or reworded: the run refuses something the fixture does not hold.
    expect([...firedMessages].filter((m) => !expectedMessages.has(m))).toEqual([]);
    // Deleted or weakened: the fixture holds a refusal the run no longer produces.
    expect([...expectedMessages].filter((m) => !firedMessages.has(m))).toEqual([]);
  });

  it('records the two refusals a start-up cannot reach, rather than counting them as reachable', () => {
    const expected = ofClass('hand-built-only');
    expect(handBuiltOnlyCases.map((c) => c.reason).sort()).toEqual(expected.map((entry) => entry.reason).sort());

    for (const entry of expected) {
      const testCase = handBuiltOnlyCases.find((c) => c.reason === entry.reason)!;
      // A start-up never produces the guard's message, because `optional()` has already filled a default...
      const atStartUp = startUp(testCase.env);
      expect(atStartUp).toBe(entry.actual_at_startup);
      expect(atStartUp).not.toBe(entry.message);
      // ...while the guard line itself still exists, and still refuses a parsed configuration whose value is empty. The
      // module is loaded from the valid base here so this assertion does not depend on whichever case ran last.
      const loaded = parsed();
      const emptied = entry.reason.startsWith('CLIENT_URL') ? { ...loaded.env, CLIENT_URL: '' } : { ...loaded.env, ADMIN_URL: '' };
      expect(() => loaded.assertProductionSecretsAreSafe(emptied)).toThrow(entry.message!);
    }
  });

  it('still cannot fire the CORS_ORIGINS refusal (#178)', () => {
    expect(ofClass('never')).toHaveLength(1);
    expect(ofClass('never')[0].settings).toEqual(['CORS_ORIGINS']);
    expect(startUp(neverCase.env)).toBeNull();
  });

  it('fires the seven seller-identity refusals in the configuration that boots (#177)', () => {
    // Before #177 these were `unbootable-only`: the checks sat inside `!ALLOW_SANDBOX_EINVOICING`, that flag was mandatory to boot, and the flag
    // was exactly what skipped them - so a hosted clinic could print documents headed as tax invoices with placeholder seller details. They are
    // reachable now, and this case pins that they fire with the pilot flag ON, which is the only way production starts.
    const expected = ofClass('reachable').filter((entry) => sellerCases.some((c) => c.reason === entry.reason));
    expect(sellerCases.map((c) => c.reason).sort()).toEqual(expected.map((entry) => entry.reason).sort());

    for (const entry of expected) {
      const broken = sellerCases.find((c) => c.reason === entry.reason)!;
      expect(broken.env.ALLOW_SANDBOX_EINVOICING).toBe('true');
      expect(startUp(broken.env)).toBe(entry.message);
      // And the flag does not decide it either way: with the pilot off the same value is refused by the same check.
      expect(startUp({ ...broken.env, ALLOW_SANDBOX_EINVOICING: 'false' })).toBe(entry.message);
    }

    // The flag still does its own job - a sandbox provider with real seller details boots.
    expect(startUp({ ...BASE_ENV, ALLOW_SANDBOX_EINVOICING: 'true' })).toBeNull();
    // And the provider refusal it gates is still there for the configuration that does not set it.
    expect(startUp({ ...BASE_ENV, ALLOW_SANDBOX_EINVOICING: 'false' })).toMatch(/EINVOICE_PROVIDER=sandbox is refused in production/);
  });

  it('records the site count and every class', () => {
    expect(fixture.refusals).toHaveLength(fixture.counts.refusal_sites);
    expect(fixture.counts.refusal_sites).toBe(36);
    for (const name of ['reachable', 'unbootable-only', 'hand-built-only', 'never'] as const) {
      expect(fixture.counts[name]).toBe(ofClass(name).length);
    }
    expect(
      fixture.counts.reachable + fixture.counts['unbootable-only'] + fixture.counts['hand-built-only'] + fixture.counts.never,
    ).toBe(36);
  });
});

describe('a local installation keeps the safety intent without the network', () => {
  it('starts with no console secrets, no public-site secret, no seller details, no e-invoice provider and a heartbeat file', () => {
    expect(startUp(LOCAL_ENV)).toBeNull();
  });

  it('does not need an address for a console it does not run', () => {
    // The reviewer's finding: `optional('ADMIN_URL', 'http://localhost:5174')` means the origin check would otherwise
    // refuse a local installation that (rightly) declares no admin address.
    expect(LOCAL_ENV.ADMIN_URL).toBe('');
    expect(startUp(LOCAL_ENV)).toBeNull();
    // The client address is still checked, because the clinic does serve one.
    expect(startUp({ ...LOCAL_ENV, CLIENT_URL: '' })).toMatch(/CLIENT_URL must use https/);
  });

  it('refuses a heartbeat that is an address instead of a path', () => {
    expect(startUp({ ...LOCAL_ENV, BACKUP_HEARTBEAT_FILE: 'https://hc.example.com/ping' })).toMatch(
      /BACKUP_HEARTBEAT_FILE must be a filesystem path, not a URL/,
    );
  });

  it('refuses to start when the heartbeat file is missing, because a backup that stops still has to be noticed', () => {
    expect(startUp({ ...LOCAL_ENV, BACKUP_HEARTBEAT_FILE: '' })).toMatch(/BACKUP_HEARTBEAT_FILE is required in a local profile/);
  });

  it('requires the console\'s secrets again when the console is forced on', () => {
    // The address is declared here so the case isolates the secret: with the console on and no address at all, the origin
    // check refuses first, which proves the installation stops but not that the secret is required.
    expect(
      startUp({ ...LOCAL_ENV, LOCAL_CONSOLE_ENABLED: 'true', ADMIN_URL: 'https://clinic.local:5174' }),
    ).toMatch(/PLATFORM_JWT_SECRET is required/);
    expect(
      startUp({
        ...LOCAL_ENV,
        LOCAL_CONSOLE_ENABLED: 'true',
        PLATFORM_JWT_SECRET: 'p'.repeat(44),
        ADMIN_URL: 'https://clinic.local:5174',
        PLATFORM_ALLOWED_IPS: '127.0.0.1/32',
      }),
    ).toBeNull();
  });

  it('still refuses every developer switch', () => {
    expect(startUp({ ...LOCAL_ENV, DEV_QUICK_LOGIN: 'true' })).toMatch(/DEV_QUICK_LOGIN is refused/);
    expect(startUp({ ...LOCAL_ENV, DEV_TIME_TRAVEL: 'true' })).toMatch(/DEV_TIME_TRAVEL is refused/);
    expect(startUp({ ...LOCAL_ENV, NODE_ENV: 'staging', MFA_ENFORCE_PRIVILEGED: 'false' })).toMatch(/MFA_ENFORCE_PRIVILEGED=false is refused/);
  });

  it('still refuses the shared refusals: secrets and cookies', () => {
    expect(startUp({ ...LOCAL_ENV, JWT_SECRET: 'secret' })).toMatch(/JWT_SECRET is too short/);
    expect(startUp({ ...LOCAL_ENV, COOKIE_SECURE: 'false' })).toMatch(/COOKIE_SECURE must be true/);
  });

  it('does not ask a local clinic for seller details it cannot issue documents with', () => {
    expect(LOCAL_ENV.SELLER_NAME).toBe('Clinic System Co.');
    expect(startUp(LOCAL_ENV)).toBeNull();
  });

  it('is never a way to stop being production-like', () => {
    // APP_ENV=staging with NODE_ENV=production is what switches the secret checks off, in both profiles.
    expect(startUp({ ...LOCAL_ENV, APP_ENV: 'staging', JWT_SECRET: 'secret' })).toBeNull();
    expect(startUp({ ...LOCAL_ENV, JWT_SECRET: 'secret' })).toMatch(/JWT_SECRET is too short/);
  });
});
