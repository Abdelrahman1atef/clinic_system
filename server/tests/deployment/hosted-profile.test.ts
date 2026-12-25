import { capabilitiesOf } from '../../src/config/env';
import { CONDITIONS } from '../../src/shared/connectivity';
import { CLOUD_ONLY_PREFIXES, refusalFor } from '../../src/shared/profile-routes';
import { queueDriver } from '../../src/shared/queue';

/**
 * 079 WP-02 T020-01 (OPS-10): the hosted profile is unchanged by everything the local profile added.
 *
 * OPS-10 names five properties. Three are already pinned, by tests written for the change that made them worth pinning, and this file
 * points at them rather than restating them in a weaker form:
 *
 *  - **the guard set** - `tests/architecture/env-guard-baseline.test.ts` against `env-guard-baseline.json`, the fixture committed at
 *    `5e26f820`. It fails on a missing pair, a changed pair, and a hosted configuration that stopped being production-like. That is the
 *    comparison OPS-10 asks for, and a second copy of it here would be a second place to weaken;
 *  - **the route surface** - `tests/architecture/profile-routes.test.ts`, which proves a hosted installation still serves the console,
 *    the public site and the webhooks, and that a local one refuses exactly those three;
 *  - **permission and financial behaviour under an entitlement** - `tests/entitlements/resolve.test.ts` ("does not change hosted: the
 *    same empty inputs still withhold everything but the essentials"), which is the hosted half of the local book opening without a plan.
 *
 * What none of them asserts, and why this file exists:
 *
 *  - the **capability record itself** for a hosted installation, key by key. `capabilitiesOf` is the one function every route guard, the
 *    console, the public site, MFA and the single-tenant bootstrap read, and a value flipped for a clinic is invisible in all three tests
 *    above;
 *  - that **no cloud-only prefix is refused** on hosted, including the financial prefixes, which is the property a broken `refusalFor`
 *    would take away first;
 *  - the **queue driver a hosted installation resolves when nothing sets `QUEUE_DRIVER`**. The local profile's database queue is chosen by
 *    a setting; the property is that the absence of that setting still means Redis, and that cannot be read from a module this shard has
 *    already loaded with its own environment.
 *
 * Nothing here needs a database or a Redis, so all of it runs in every shard. The end-to-end exercise OPS-10 also asks for - a hosted
 * installation walked against the changed build, recorded as `EV-T020-nn-OPS-10-Rnnn` - is not a test and is not claimed by this file.
 */
const hosted = capabilitiesOf({ DEPLOYMENT_PROFILE: 'hosted', LOCAL_CONSOLE_ENABLED: false });

describe('the hosted profile is unchanged (079 T020-01, OPS-10)', () => {
  it('keeps every capability a hosted installation had, and none of the clinic ones', () => {
    // Exact equality, not a subset: a capability ADDED for the local profile and left true here is a hosted change too, and `toEqual`
    // reports it. The keys are the record `DeploymentCapabilities` declares, so adding one is a deliberate edit to this list.
    expect(hosted).toEqual({
      console: true,
      publicSite: true,
      einvoicing: true,
      // #754: the capability exists on this profile (the OAuth client is what turns the button on), and it is false on a local one.
      googleSignIn: true,
      heartbeat: 'external',
      trial: true,
      singleTenant: false,
      // The owner's decision of 2026-12-24 removed the second factor from every profile, hosted included. This record is key by key so a change to
      // it is a diff a reviewer reads, and that is what makes this line a record of a decision rather than an accident.
      mfa: false,
    });
  });

  it('refuses none of the hosted-only prefixes, and keeps the financial routes reachable', () => {
    // The three prefixes the local profile turns off, plus the routes whose loss would be a financial change rather than a routing one:
    // the clinic's own invoices and payments stay mounted on a hosted installation, and so does tenant provisioning.
    const hostedPaths = [
      ...CLOUD_ONLY_PREFIXES.map((entry) => entry.prefix),
      ...CLOUD_ONLY_PREFIXES.map((entry) => `${entry.prefix}/example`),
      '/api/v1/accounting/invoices',
      '/api/v1/accounting/payments',
      '/api/v1/organizations',
      '/health/ready',
    ];
    for (const path of hostedPaths) {
      expect({ path, refusal: refusalFor(path, hosted) }).toEqual({ path, refusal: null });
    }
  });

  it('still queues over Redis by default', () => {
    // The local profile chooses the database queue with QUEUE_DRIVER=postgres. A hosted installation that silently inherited it would run
    // its twelve queues in a table nobody provisioned for them.
    expect(queueDriver()).toBe('redis');
  });

  it('resolves that driver from an unset QUEUE_DRIVER, not from the value this shard happens to carry', () => {
    // The case above reads the module the shard already loaded, so it would pass even if the default flipped to postgres - this box has no
    // QUEUE_DRIVER either way. The property OPS-10 names is what a hosted installation does when nothing sets the variable, so the
    // configuration is resolved again from a cleared environment. Without this case the driver check above cannot bite.
    const saved = process.env.QUEUE_DRIVER;
    delete process.env.QUEUE_DRIVER;
    try {
      jest.resetModules();
      let fresh: typeof import('../../src/shared/queue') | null = null;
      jest.isolateModules(() => {
        fresh = require('../../src/shared/queue') as typeof import('../../src/shared/queue');
      });
      expect((fresh as unknown as typeof import('../../src/shared/queue')).queueDriver()).toBe('redis');
    } finally {
      if (saved === undefined) delete process.env.QUEUE_DRIVER;
      else process.env.QUEUE_DRIVER = saved;
      jest.resetModules();
    }
  });

  it('reports the eight §6.2 conditions, so the readiness contract has something to name', () => {
    // The contract itself (both answers, both keys, the state and the history) is pinned by `tests/observability/connectivity.test.ts` and
    // `tests/observability/health-ready.test.ts`. What is pinned here is the list the readiness answer is built from, because a condition
    // quietly dropped for a clinic is a hosted readiness payload that changed shape.
    expect([...CONDITIONS]).toEqual([
      'internet', 'host', 'database', 'redis', 'processing', 'cloud_backup', 'license_refresh', 'external_provider',
    ]);
  });
});
