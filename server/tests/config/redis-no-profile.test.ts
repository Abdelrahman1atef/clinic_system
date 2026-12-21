// The local profile, before anything reads the environment.
import '../setup/no-cache-store';

import redis, { RedisNotInProfileError } from '../../src/config/redis';
import { cacheConfigured } from '../../src/shared/cache';

/**
 * #360: on the profile that has no Redis, a command must fail at once and say why, and no socket may be opened at all.
 *
 * This is the half that ends the minute of retries. On the Windows installer lane the shared client resolved `REDIS_HOST=redis` - the compose service name the
 * example `.env` still carries - so `getaddrinfo ENOTFOUND redis` came back every three seconds for as long as ioredis kept retrying, and `POST /auth/login`
 * outlived its client's 60-second timeout while `/health/ready` stayed green. A hang is the worst shape this can take: it reads as a slow clinic rather than as
 * a service that is not there.
 */
describe('the Redis client on a profile that has none (#360)', () => {
  it('is never configured, and has opened no socket', () => {
    expect(cacheConfigured()).toBe(false);
    // `wait` is ioredis's "constructed, not connected": `lazyConnect` means nothing dialled, and the refusal below must not dial either.
    expect(redis.status).toBe('wait');
  });

  it('refuses a command immediately, with a message that names the profile', async () => {
    await expect(redis.get('org:any:anything')).rejects.toBeInstanceOf(RedisNotInProfileError);
    await expect(redis.get('org:any:anything')).rejects.toThrow(/CACHE_STORE=none/);
    await expect(redis.mget('v', 'k')).rejects.toThrow(/the clinic keeps its data in the database/);
  });

  it('still has opened no socket after the refusals', () => {
    expect(redis.status).toBe('wait');
  });

  it('refuses a duplicated client and an explicit connect, rather than dialling', async () => {
    // `duplicate()` copies the options and not the instance-level override, so without the fix on it a duplicated client would attempt a connection - the
    // reviewer's point, and the reason this case exists.
    const copy = redis.duplicate();
    await expect(copy.get('org:any:anything')).rejects.toBeInstanceOf(RedisNotInProfileError);
    expect(copy.status).toBe('wait');
    await expect(redis.connect()).rejects.toBeInstanceOf(RedisNotInProfileError);
    expect(redis.status).toBe('wait');
  });
});
