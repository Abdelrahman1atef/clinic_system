export {};

import express from 'express';
import request from 'supertest';

/**
 * #257: a Redis hiccup must not lock a clinic out.
 *
 * The credential buckets fail closed on purpose, but "closed" used to mean 503 for every request in the bucket - so a cache that could not answer made sign-in
 * impossible. The fallback bucket keeps a coarse per-instance limit instead: the guess is still slowed, and the clinic can still get in. When it refuses, the code
 * says the limiter is degraded (`errors.rate_limit_unavailable`) rather than pretending the service is down.
 */
jest.mock('../../src/config/redis', () => ({
  __esModule: true,
    // #370: the real module's other exports, so a caller that starts importing one is not undefined here.
    redisConfigured: () => true,
    RedisNotInProfileError: class extends Error {},
  default: {
    eval: () => Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:6379')),
    multi: () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:6379');
    },
    get: () => Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:6379')),
    ttl: () => Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:6379')),
  },
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { rateLimit, fallbackBucket } = require('../../src/middleware/rate-limit.middleware') as typeof import('../../src/middleware/rate-limit.middleware');

const appWith = (limit: number) => {
  const app = express();
  app.use(rateLimit({ bucket: 'signin-test', limit, windowSeconds: 60, key: () => 'the-address', failOpen: false }));
  app.get('/login', (_req, res) => res.json({ ok: true }));
  return app;
};

describe('the credential buckets while Redis is unreachable (#257)', () => {
  beforeEach(() => fallbackBucket.reset());

  it('still answers, instead of 503-ing the clinic out of its own login', async () => {
    const res = await request(appWith(3)).get('/login');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it('keeps a limit, and refuses with the degraded code rather than "service unavailable"', async () => {
    const app = appWith(2);
    expect((await request(app)).get('/login')).toBeTruthy();
    await request(app).get('/login');
    await request(app).get('/login');
    const refused = await request(app).get('/login');
    expect(refused.status).toBe(429);
    expect(JSON.stringify(refused.body)).toContain('rate_limit_unavailable');
    expect(JSON.stringify(refused.body)).not.toContain('service_unavailable');
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('counts per key, so one address cannot spend another one’s allowance', () => {
    const first = fallbackBucket.consume('rl:signin:a', 2, 60);
    const other = fallbackBucket.consume('rl:signin:b', 2, 60);
    const second = fallbackBucket.consume('rl:signin:a', 2, 60);
    const third = fallbackBucket.consume('rl:signin:a', 2, 60);
    expect([first.allowed, other.allowed, second.allowed, third.allowed]).toEqual([true, true, true, false]);
  });

  it('evicts closed windows, and never a live one', () => {
    fallbackBucket.maxEntries = 5;
    const longAgo = Date.now() - 3600_000;
    for (let i = 0; i < 5; i += 1) fallbackBucket.consume(`rl:signin:stale-${i}`, 2, 60, longAgo);
    // All five have closed, so the map is not really full: the newcomer is counted and the closed ones go.
    const fresh = fallbackBucket.consume('rl:signin:new', 2, 60);
    expect(fresh.allowed).toBe(true);
    expect(fallbackBucket.counts.size).toBeLessThanOrEqual(5);
    expect([...fallbackBucket.counts.keys()]).toContain('rl:signin:new');
  });

  it('refuses a newcomer when every entry is live, rather than forgetting one and handing it a fresh allowance', () => {
    fallbackBucket.maxEntries = 3;
    for (let i = 0; i < 3; i += 1) expect(fallbackBucket.consume(`rl:signin:live-${i}`, 2, 60).allowed).toBe(true);
    // The map is full of live windows: the newcomer is refused, and - the point of the case - no live entry was dropped.
    const refused = fallbackBucket.consume('rl:signin:newcomer', 2, 60);
    expect(refused.allowed).toBe(false);
    expect(refused.resetSeconds).toBeGreaterThan(0);
    expect([...fallbackBucket.counts.keys()]).toEqual(['rl:signin:live-0', 'rl:signin:live-1', 'rl:signin:live-2']);
    // And an address already counted keeps its own count rather than starting over.
    expect(fallbackBucket.consume('rl:signin:live-0', 2, 60).allowed).toBe(true);
    expect(fallbackBucket.consume('rl:signin:live-0', 2, 60).allowed).toBe(false);
  });
});
