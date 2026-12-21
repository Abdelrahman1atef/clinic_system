// The local profile, before anything reads the environment.
import '../setup/no-cache-store';

import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, ADMIN_EMAIL, ADMIN_PASSWORD } from '../setup/auth';

/**
 * #360: **a clinic whose machine has no Redis can sign in.**
 *
 * The Windows installer lane is the only place this profile runs end to end, and there it failed like this: `/health/ready` answered 200, the setup had created
 * the Owner, and `POST /api/v1/auth/login` never answered - 63 seconds until the client gave up - while `clinic-api.out.log` printed `getaddrinfo ENOTFOUND
 * redis` every three seconds. `entitlement.service.resolve` and `announcement.service.activeFor` called `redis` directly, outside `cache.ts`'s guard, and both
 * are on the sign-in path.
 *
 * The assertion that matters is the spy, not the 200: a 200 can come from a path that never reached the unguarded call. Remove the `cacheConfigured()` guard
 * from either call site and `sendCommand` is invoked, which fails this test.
 */
describe('a sign-in on an installation with no Redis (#360)', () => {
  beforeAll(async () => {
    await resetDb();
    await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('answers with a token, and never sends a command to the Redis client', async () => {
    const send = jest.spyOn(redis as unknown as { sendCommand: (...args: unknown[]) => Promise<unknown> }, 'sendCommand');
    const res = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });

    expect(res.status).toBe(200);
    expect(typeof res.body.data.token).toBe('string');
    // The clinic's entitlements and announcements are still in the answer: the paths ran, they just computed instead of caching.
    expect(res.body.data.organization).toBeDefined();
    expect(send).not.toHaveBeenCalled();
    expect(redis.status).toBe('wait');
  });
});
