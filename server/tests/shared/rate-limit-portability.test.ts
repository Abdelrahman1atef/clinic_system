export {};

/**
 * #257: the limiter runs on Redis 6.2 as well as 7.
 *
 * The defect this pins: `MULTI ... EXPIRE key 60 NX` is 7.0+ syntax. On 6.2 the queued command is a syntax error, `EXEC` aborts, `hitWindow` throws, and the
 * middleware answered 503 for every request in that bucket - a login outage caused by a cache version, with CI green because it pins `redis:7-alpine`.
 *
 * The stub below is a 6.2-shaped client: `eval` works (Lua is what the module uses now) and `multi` throws, exactly as an old server would if the old command were
 * sent. A limiter that regresses to `MULTI` fails here, and the counts are asserted so a limiter that keeps running but counts wrong fails too.
 */
const store = new Map<string, { count: number; expiresAt: number | null }>();

const evalStub = async (_script: string, _numKeys: number, key: string, windowSeconds: number) => {
  const now = Date.now();
  const entry = store.get(key) ?? { count: 0, expiresAt: null };
  entry.count += 1;
  if (entry.expiresAt === null) entry.expiresAt = now + Number(windowSeconds) * 1000;
  store.set(key, entry);
  const ttl = entry.expiresAt === null ? -1 : Math.max(1, Math.ceil((entry.expiresAt - now) / 1000));
  return [entry.count, ttl];
};

jest.mock('../../src/config/redis', () => ({
  __esModule: true,
  default: {
    eval: (script: string, numKeys: number, key: string, windowSeconds: number) => evalStub(script, numKeys, key, windowSeconds),
    // A 6.2 server: any MULTI transaction is a syntax error, which is what the old code produced.
    multi: () => {
      throw new Error('ERR syntax error: EXPIRE key 60 NX is Redis 7.0+');
    },
  },
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { hit, hitWindow } = require('../../src/shared/rate-limit') as typeof import('../../src/shared/rate-limit');

describe('the rate limiter on a Redis without the 7.0 syntax (#257)', () => {
  beforeEach(() => store.clear());

  it('counts hits and refuses at the limit, without a MULTI transaction', async () => {
    expect(await hit('rl:test:a', 2, 60)).toEqual({ allowed: true, remaining: 1 });
    expect(await hit('rl:test:a', 2, 60)).toEqual({ allowed: true, remaining: 0 });
    expect(await hit('rl:test:a', 2, 60)).toEqual({ allowed: false, remaining: 0 });
  });

  it('reports the window and keeps it fixed rather than sliding', async () => {
    const first = await hitWindow('rl:test:b', 5, 60);
    expect(first.resetSeconds).toBeGreaterThan(55);
    // A later hit inside the window must not push the reset forward - that is what `EXPIRE ... NX` was for, and the Lua script keeps it.
    const later = await hitWindow('rl:test:b', 5, 60);
    expect(later.resetSeconds).toBeLessThanOrEqual(first.resetSeconds);
    expect(later.remaining).toBe(3);
  });

  it('never calls a MULTI transaction, which a 6.2 server rejects', async () => {
    const redis = (await import('../../src/config/redis')).default as unknown as { multi: () => unknown };
    expect(() => redis.multi()).toThrow(/syntax error/);
    await expect(hit('rl:test:c', 1, 60)).resolves.toEqual({ allowed: true, remaining: 0 });
  });
});
