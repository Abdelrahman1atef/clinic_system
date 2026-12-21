// The local profile, before anything reads the environment.
import '../setup/no-cache-store';

import redis from '../../src/config/redis';
import { cacheConfigured } from '../../src/shared/cache';

/**
 * #360: **the two caches that bypassed the seam now ask first, and the answer is computed rather than waited for.**
 *
 * The Windows installer lane is where this failed: `/health/ready` answered 200, the setup had created the Owner, and `POST /api/v1/auth/login` never answered -
 * 63 seconds until the client gave up - while `clinic-api.out.log` printed `getaddrinfo ENOTFOUND redis` every three seconds. Both of these functions are on the
 * sign-in path (`auth.service` resolves entitlements at line 167 and the session's announcements at line 597) and both called `redis` directly, outside
 * `shared/cache.ts`'s guard.
 *
 * The assertions are on the commands, not on the answer: a value can come back from a path that also called Redis and fell back. Removing either
 * `cacheConfigured()` guard makes `mget` and `set` be called, which fails these tests. The harness's own `redis.flushdb()` is stubbed below for the same reason
 * it is not evidence: it is the test database being emptied, not the application asking for a cache.
 */
jest.mock('../../src/modules/entitlement/entitlement.repository', () => ({
  findStamp: jest.fn(async () => 'stamp-1'),
  findInputs: jest.fn(async () => ({ planKeys: ['core.billing'], overrides: [], specialties: [], flags: [] })),
}));

jest.mock('../../src/modules/announcement/announcement.repository', () => ({
  activeAt: jest.fn(async () => []),
  organizationFacts: jest.fn(async () => ({ organizationId: 'org-1', country: 'EG', specialtySlugs: [], planKeys: [] })),
}));

import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import * as announcementService from '../../src/modules/announcement/announcement.service';

describe('the entitlement and announcement caches on a profile with no Redis (#360)', () => {
  const commands = ['mget', 'set', 'del', 'incr', 'get'];
  const spies = () => commands.map((name) => jest.spyOn(redis as unknown as Record<string, () => Promise<unknown>>, name));

  it('is the profile with no store', () => {
    expect(cacheConfigured()).toBe(false);
  });

  it('resolves entitlements from the database without sending a single cache command', async () => {
    const watched = spies();
    const entitlements = await entitlementService.resolve('org-1');
    expect(entitlements.modules.length).toBeGreaterThan(0);
    for (const spy of watched) expect(spy).not.toHaveBeenCalled();
    expect(redis.status).toBe('wait');
  });

  it('reads the active announcements from the database the same way', async () => {
    const watched = spies();
    await expect(announcementService.activeFor('org-1', new Date('2026-12-21T12:00:00Z'))).resolves.toEqual([]);
    for (const spy of watched) expect(spy).not.toHaveBeenCalled();
    expect(redis.status).toBe('wait');
  });

  it('does not send an invalidation either', async () => {
    const watched = spies();
    await entitlementService.bust('org-1');
    await entitlementService.bustAll();
    for (const spy of watched) expect(spy).not.toHaveBeenCalled();
  });
});
