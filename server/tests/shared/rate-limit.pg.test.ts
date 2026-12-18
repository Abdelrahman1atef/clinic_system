import { PrismaClient } from '@prisma/client';
import { postgresLimiter } from '../../src/shared/rate-limit.pg';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { TEST_DATABASE_URL } from '../setup/env';

/**
 * 079: the rate limiter in the database. The contract is the Redis one - a **fixed** window, every hit counted, one step per hit - and the case that matters is not
 * that the counter looks right afterwards but that a **concurrent burst cannot get more than the limit through**.
 *
 * Two clients, so two connections from the database's point of view: a second process is exactly that. If the upsert were a read followed by a write, both would
 * read the same count and both would be allowed.
 */
const limiter = postgresLimiter();

/** A second connection, standing in for a second process. */
const otherClient = (): PrismaClient => new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });

beforeEach(async () => {
  await resetDb();
});
afterAll(async () => {
  await disconnectDb();
});

describe('the rate limiter in the database', () => {
  it('counts hits in one window and refuses the one past the limit', async () => {
    const results = [];
    for (let attempt = 0; attempt < 4; attempt += 1) results.push(await limiter.hit('rl:test:count', 3, 60));
    expect(results.map((result) => result.allowed)).toEqual([true, true, true, false]);
    expect(results.map((result) => result.remaining)).toEqual([2, 1, 0, 0]);
  });

  it('lets exactly the limit through when two connections burst at the same instant', async () => {
    const second = otherClient();
    const secondLimiter = (() => {
      // The same store, but every call goes through its own client, so the two sides do not share a pool.
      const pg = require('../../src/shared/rate-limit.pg') as typeof import('../../src/shared/rate-limit.pg');
      return pg.postgresLimiter(second);
    })();
    const burst = 20;
    const limit = 5;
    const calls = Array.from({ length: burst }, (_, index) =>
      index % 2 === 0 ? limiter.hit('rl:test:burst', limit, 60) : secondLimiter.hit('rl:test:burst', limit, 60),
    );
    const results = await Promise.all(calls);
    const allowed = results.filter((result) => result.allowed).length;
    // Not "roughly": the row lock serialises the upserts, so the counts are 1..20 and exactly five of them are within the limit.
    expect(allowed).toBe(limit);
    const rows = await prisma.$queryRawUnsafe<{ count: number }[]>(`SELECT count FROM rate_limit_windows WHERE key = $1`, 'rl:test:burst');
    expect(rows[0].count).toBe(burst);
    await second.$disconnect();
  });

  it('keeps the window fixed: a later hit does not move the stored expiry', async () => {
    await limiter.hitWindow('rl:test:fixed', 10, 60);
    const readExpiry = async (): Promise<string> => {
      const rows = await prisma.$queryRawUnsafe<{ expires_at: Date }[]>(`SELECT expires_at FROM rate_limit_windows WHERE key = $1`, 'rl:test:fixed');
      return rows[0].expires_at.toISOString();
    };
    const before = await readExpiry();
    const second = await limiter.hitWindow('rl:test:fixed', 10, 60);
    const after = await readExpiry();
    // The stored expiry, byte-identical: a sliding window would move it forward on every hit, which is the failure this case exists for. No sleeping, and no
    // rounding through `resetSeconds`, which is a ceil and would hide a one-second slide.
    expect(after).toBe(before);
    expect(second.remaining).toBe(8);
  });

  it('starts a new window once the old one has expired', async () => {
    await limiter.hit('rl:test:expire', 1, 60);
    await limiter.hit('rl:test:expire', 1, 60);
    await prisma.$executeRawUnsafe(`UPDATE rate_limit_windows SET expires_at = now() - interval '1 second' WHERE key = $1`, 'rl:test:expire');
    const after = await limiter.hitWindow('rl:test:expire', 1, 60);
    expect(after.allowed).toBe(true);
    expect(after.remaining).toBe(0);
  });

  it('reads a window without counting a hit', async () => {
    await limiter.hit('rl:test:peek', 2, 60);
    const peeked = await limiter.peekWindow('rl:test:peek', 2);
    const again = await limiter.peekWindow('rl:test:peek', 2);
    expect(peeked.remaining).toBe(1);
    expect(again.remaining).toBe(1);
    expect((await limiter.peekWindow('rl:test:absent', 2)).remaining).toBe(2);
  });

  it('gives a hit back, and never below zero', async () => {
    await limiter.hit('rl:test:release', 5, 60);
    await limiter.hit('rl:test:release', 5, 60);
    await limiter.releaseWindow('rl:test:release');
    expect((await limiter.peekWindow('rl:test:release', 5)).remaining).toBe(4);
    await limiter.releaseWindow('rl:test:release');
    await limiter.releaseWindow('rl:test:release');
    expect((await limiter.peekWindow('rl:test:release', 5)).remaining).toBe(5);
  });

  it('sweeps only expired windows', async () => {
    await limiter.hit('rl:test:live', 5, 60);
    await limiter.hit('rl:test:dead', 5, 60);
    await prisma.$executeRawUnsafe(`UPDATE rate_limit_windows SET expires_at = now() - interval '1 second' WHERE key = $1`, 'rl:test:dead');
    expect(await limiter.sweepExpired(100)).toBe(1);
    expect((await limiter.peekWindow('rl:test:live', 5)).remaining).toBe(4);
  });
});
