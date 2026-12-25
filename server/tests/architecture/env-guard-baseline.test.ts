import fs from 'fs';
import path from 'path';
import { capabilitiesOf } from '../../src/config/env';
import { BASE_ENV, LOCAL_ENV, reachableCases, sellerCases, addressCases, noExtraOriginCase } from './env-guard-cases';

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
      // #754: Google sign-in is a hosted-web capability - the profile may offer it, and the OAuth client still has to be configured.
      googleSignIn: true,
      heartbeat: 'external',
      trial: true,
      // #130: a hosted deployment is a platform holding many clinics; only a clinic's own machine is single-tenant.
      singleTenant: false,
      // #557 put a second factor on a hosted deployment. The owner removed it from every profile on 2026-12-24, and this record says so.
      mfa: false,
    });
  });

  it('local has none of them and a heartbeat file', () => {
    expect(capabilitiesOf({ DEPLOYMENT_PROFILE: 'local', LOCAL_CONSOLE_ENABLED: false })).toEqual({
      console: false,
      publicSite: false,
      einvoicing: false,
      // #754: and no Google. A clinic's own machine has to open with no internet, so its Google routes refuse and its screen does not offer them.
      googleSignIn: false,
      heartbeat: 'file',
      // 079 (#358): and no trial. A machine the clinic bought has no subscription behind it and no way to buy from it, so a
      // banner counting down the days is an advertisement for something this installation cannot do.
      trial: false,
      // #130: and one clinic. A machine the clinic bought runs that clinic, and there is no owner-facing way to make a second organisation.
      singleTenant: true,
      // #557: and no second factor. The local setup never asks for one, and sign-in on a local profile never demands one - not even from an account that
      // enrolled one on an older build. The code path stays; the capability is what turns it off. #531 is the only way back in on a local install.
      mfa: false,
    });
  });

  it('local with the console forced on gets the console and nothing else', () => {
    expect(capabilitiesOf({ DEPLOYMENT_PROFILE: 'local', LOCAL_CONSOLE_ENABLED: true })).toEqual({
      console: true,
      publicSite: false,
      einvoicing: false,
      // #754: the console forced on changes nothing about Google, which still needs the internet.
      googleSignIn: false,
      heartbeat: 'file',
      trial: false,
      // #130: the console is a page on that machine, not a second clinic behind it.
      singleTenant: true,
      // #557: and still no second factor - the console being on does not make an authenticator available on a clinic's own machine.
      mfa: false,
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
    // #178: the two address cases are reachable now, so they are part of the set the run has to reproduce.
    const cases = [...reachableCases, ...sellerCases, ...addressCases];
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

  it('reaches the two address refusals, and no refusal is unreachable any more (#178)', () => {
    const expected = ofClass('reachable').filter((entry) => addressCases.some((c) => c.reason === entry.reason));
    expect(addressCases.map((c) => c.reason).sort()).toEqual(expected.map((entry) => entry.reason).sort());
    for (const entry of expected) {
      const testCase = addressCases.find((c) => c.reason === entry.reason)!;
      expect(startUp(testCase.env)).toBe(entry.message);
    }
    // The point of the change: nothing is left in a class a start-up cannot reach.
    expect(ofClass('hand-built-only')).toEqual([]);
    expect(ofClass('never')).toEqual([]);
    // And the gap the deleted CORS_ORIGINS refusal covered is still shut: an installation that adds no extra origin boots, because CLIENT_URL
    // is required and is always an allowed origin.
    expect(startUp(noExtraOriginCase.env)).toBeNull();
    // ...while an installation that sets no client address at all is refused, by name.
    expect(startUp({ ...BASE_ENV, CLIENT_URL: '' })).toBe('CLIENT_URL is required in production');
  });

  it('records the site count and every class', () => {
    expect(fixture.refusals).toHaveLength(fixture.counts.refusal_sites);
    // #694: 35 until the second factor went; the hosted refusal of MFA_ENFORCE_PRIVILEGED=false went with it, and the flag is inert.
    expect(fixture.counts.refusal_sites).toBe(34);
    for (const name of ['reachable', 'unbootable-only', 'hand-built-only', 'never'] as const) {
      expect(fixture.counts[name]).toBe(ofClass(name).length);
    }
    expect(
      fixture.counts.reachable + fixture.counts['unbootable-only'] + fixture.counts['hand-built-only'] + fixture.counts.never,
    ).toBe(34);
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
    // The client address is still required, because the clinic does serve one - and it is refused by name rather than through the loopback
    // default's shape, which is what #178 fixed.
    expect(startUp({ ...LOCAL_ENV, CLIENT_URL: '' })).toBe('CLIENT_URL is required in production');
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
    // #694 inverted: this asserted that a hosted start-up with MFA_ENFORCE_PRIVILEGED=false was refused. With no second factor there is nothing to refuse, and
    // refusing would have stopped a hosted installation from starting over a setting that does nothing. It starts.
    expect(startUp({ ...BASE_ENV, NODE_ENV: 'staging', MFA_ENFORCE_PRIVILEGED: 'false' })).toBeNull();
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
