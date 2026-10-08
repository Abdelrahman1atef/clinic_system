import redis from '../../src/config/redis';
import { hit } from '../../src/shared/rate-limit';

const PREFIX = 'test:rl:';

/** 023 research R12 (MVP v1.18 §13 rule 19): a fixed-window counter in Redis (test Redis DB 1). */
describe('rate limit hit()', () => {
  const clear = async () => {
    const keys = await redis.keys(`${PREFIX}*`);
    if (keys.length) await redis.del(...keys);
  };

  beforeEach(clear);
  afterAll(async () => {
    await clear();
    await redis.quit().catch(() => undefined);
  });

  it('allows up to the limit in a window and refuses the next ones', async () => {
    const key = `${PREFIX}user:a`;
    const results = [];
    for (let i = 0; i < 5; i++) results.push(await hit(key, 3, 60));
    expect(results).toEqual([
      { allowed: true, remaining: 2 },
      { allowed: true, remaining: 1 },
      { allowed: true, remaining: 0 },
      { allowed: false, remaining: 0 },
      { allowed: false, remaining: 0 },
    ]);
  });

  it('starts the window at the first hit and does not extend it on the next ones', async () => {
    const key = `${PREFIX}patient:b`;
    await hit(key, 10, 86_400);
    const first = await redis.ttl(key);
    expect(first).toBeGreaterThan(86_390);
    expect(first).toBeLessThanOrEqual(86_400);
    await redis.expire(key, 30); // as if most of the window had gone by
    await hit(key, 10, 86_400);
    expect(await redis.ttl(key)).toBeLessThanOrEqual(30);
  });

  it('gives a counter left without an expiry one (it can never block forever)', async () => {
    const key = `${PREFIX}orphan`;
    await redis.set(key, '7');
    expect(await hit(key, 10, 60)).toEqual({ allowed: true, remaining: 2 });
    expect(await redis.ttl(key)).toBeGreaterThan(0);
  });

  it('counts each key on its own', async () => {
    await hit(`${PREFIX}user:c`, 1, 60);
    expect(await hit(`${PREFIX}user:c`, 1, 60)).toEqual({ allowed: false, remaining: 0 });
    expect(await hit(`${PREFIX}user:d`, 1, 60)).toEqual({ allowed: true, remaining: 0 });
  });

  it('opens again when the window has passed', async () => {
    const key = `${PREFIX}short`;
    await hit(key, 1, 60);
    expect((await hit(key, 1, 60)).allowed).toBe(false);
    await redis.del(key); // the window expired
    expect(await hit(key, 1, 60)).toEqual({ allowed: true, remaining: 0 });
  });
});
