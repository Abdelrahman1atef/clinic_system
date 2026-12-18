export {};

import redis from '../../src/config/redis';
import { hit, hitWindow } from '../../src/shared/rate-limit';

/**
 * #257: the limiter runs on Redis 6.2 as well as 7, and the script itself is what is tested.
 *
 * The defect this pins: `MULTI ... EXPIRE key 60 NX` is 7.0+ syntax. On 6.2 the queued command is a syntax error, `EXEC` aborts, `hitWindow` throws, and the
 * middleware answered 503 for every request in that bucket - a login outage caused by a cache version, with CI green because it pins `redis:7-alpine`.
 *
 * **These cases run the real script against a real Redis.** A stub that implements `eval` in JavaScript proves only that the stub works: with one, changing the
 * script to an unconditional `expire` - a sliding window - left every case green. So the subject here is the script, and the script is executed.
 */
describe('the rate limiter on a real Redis (#257)', () => {
  const key = (name: string) => `rl:portability:${name}:${Date.now()}:${Math.random().toString(36).slice(2)}`;

  afterAll(async () => {
    await redis.quit();
  });

  it('counts hits and refuses at the limit', async () => {
    const k = key('count');
    expect(await hit(k, 2, 60)).toEqual({ allowed: true, remaining: 1 });
    expect(await hit(k, 2, 60)).toEqual({ allowed: true, remaining: 0 });
    expect(await hit(k, 2, 60)).toEqual({ allowed: false, remaining: 0 });
    await redis.del(k);
  });

  it('keeps the window fixed: a later hit does not push the reset forward', async () => {
    const k = key('window');
    const first = await hitWindow(k, 5, 60);
    expect(first.resetSeconds).toBeGreaterThan(55);
    // This is the property `EXPIRE ... NX` existed for. An unconditional `expire` in the script makes this fail, because every hit would reset the clock.
    await new Promise((resolve) => setTimeout(resolve, 2100));
    const later = await hitWindow(k, 5, 60);
    // Strictly less, by at least the two seconds that passed: an unconditional `expire` would put the TTL back to 60 and the window would never close.
    expect(later.resetSeconds).toBeLessThanOrEqual(first.resetSeconds - 2);
    expect(later.remaining).toBe(3);
    await redis.del(k);
  }, 20000);

  it('leaves the counter with a TTL on the first hit, so it cannot live for ever', async () => {
    const k = key('ttl');
    await hit(k, 5, 60);
    const ttl = await redis.ttl(k);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);
    await redis.del(k);
  });

  it('uses no MULTI transaction, which a 6.2 server would reject the old command in', async () => {
    // The old code path: if it comes back, this fails here rather than in a clinic's login.
    const multi = redis.multi.bind(redis);
    const spy = jest.spyOn(redis, 'multi');
    const k = key('nomb');
    await hit(k, 1, 60);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    await redis.del(k);
    expect(typeof multi).toBe('function');
  });
});
