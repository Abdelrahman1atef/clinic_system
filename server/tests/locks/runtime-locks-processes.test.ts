import { spawn } from 'child_process';
import path from 'path';
import { PrismaClient } from '@prisma/client';
import { TEST_STORE_DATABASE_URL } from '../setup/env';

/**
 * 079 (#270), property 1: mutual exclusion proven with two **processes**, not two clients in one.
 *
 * Two clients in one process share a connection pool and a heap; two servers do not. This starts two real processes
 * (`scripts/lock-probe.ts`), has one take the key and hold it, and races the other for it - then the other way round for a
 * claim, where the failure mode is a notice sent twice.
 */
const TSX = path.resolve(__dirname, '../../node_modules/.bin/tsx');
const PROBE = path.resolve(__dirname, '../../scripts/lock-probe.ts');
const PREFIX = 'test:lock:proc:';

const store = new PrismaClient({ datasourceUrl: TEST_STORE_DATABASE_URL });

afterAll(async () => {
  await store.$executeRawUnsafe(`DELETE FROM runtime_locks WHERE "key" LIKE $1`, `${PREFIX}%`).catch(() => undefined);
  await store.$disconnect();
});

/** Runs one probe process and resolves with its one JSON line (and its pid), or rejects with what it wrote to stderr. */
const probe = (key: string, holdMs = 0, options: { claim?: boolean } = {}): Promise<{ pid: number; took: boolean; line: string }> =>
  new Promise((resolve, reject) => {
    const args = [PROBE, '--key', key, '--hold-ms', String(holdMs), ...(options.claim ? ['--claim'] : [])];
    const child = spawn(TSX, args, { env: process.env });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      const line = out.split('\n')[0];
      if (line?.includes('"took"')) resolve({ ...(JSON.parse(line) as { pid: number; took: boolean }), line });
    });
    child.stderr.on('data', (chunk: Buffer) => { err += chunk.toString(); });
    child.on('exit', (code) => { if (code !== 0) reject(new Error(`probe exited ${code}: ${err}`)); });
  });

describe('two processes, one key (#270)', () => {
  it('leaves exactly one of two racing processes holding a lock', async () => {
    const key = `${PREFIX}lock`;
    const holder = await probe(key, 2500); // took it, now inside the hold
    expect(holder.took).toBe(true);
    const racer = await probe(key, 0); // a different process, while the first is holding
    expect(racer.took).toBe(false);
    expect(racer.pid).not.toBe(holder.pid);
    const [row] = await store.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM runtime_locks WHERE "key" = $1`, key);
    expect(row.n).toBe(1); // one row, the holder's - the racer wrote nothing
  }, 60_000);

  // 079 (#298): this case used to race two probes that call `tryLock` - so it never touched `claimOnce` - and spawned them together with
  // `Promise.all`. Each child pays node + tsx + Prisma cold start; the winner held 1500 ms and released, so a loser slower than that arrived after
  // the release, found the key free and legitimately took it. Two winners, decided by how loaded the runner was: it reddened `server-test (1)`
  // twice on the same sha.
  //
  // It now tests what its name says, in the order the lock case above uses: a **claim** is taken by the first process and kept (a claim is never
  // taken over, only deleted), so the second gets nothing whatever its cold start costs.
  it('lets exactly one of two processes claim a notice', async () => {
    const key = `${PREFIX}notice`;
    const first = await probe(key, 0, { claim: true });
    expect(first.took).toBe(true);
    const second = await probe(key, 0, { claim: true });
    expect(second.took).toBe(false);
    expect(second.pid).not.toBe(first.pid);
    const [row] = await store.$queryRawUnsafe<{ n: number; seconds: number }[]>(
      `SELECT count(*)::int AS n, round(extract(epoch FROM (max("expires_at") - now())))::int AS seconds FROM runtime_locks WHERE "key" = $1`,
      key,
    );
    expect(row.n).toBe(1); // the claim, still there: the loser wrote nothing and the winner never released
    // And it is a claim's retention, not a lock's: 60 s here against the 30 s the lock path takes. This is what makes the case prove the claim path
    // rather than mutual exclusion in general - a probe that quietly fell back to `tryLock` would hold 30 s and still pass the assertions above.
    expect(row.seconds).toBeGreaterThan(45);
  }, 60_000);

  it('leaves exactly one winner when two processes race to take over an expired key', async () => {
    const key = `${PREFIX}takeover`;
    // A holder that died: the row is there, its lease is not. Two processes start together against it.
    await store.$executeRawUnsafe(
      `INSERT INTO runtime_locks ("key", "owner", "expires_at") VALUES ($1, 'dead-process', now() - interval '1 second')`,
      key,
    );
    const [first, second] = await Promise.all([probe(key, 1000), probe(key, 1000)]);
    const winners = [first, second].filter((p) => p.took);
    expect(winners).toHaveLength(1);
    const [row] = await store.$queryRawUnsafe<{ owner: string }[]>(`SELECT "owner" FROM runtime_locks WHERE "key" = $1`, key);
    expect(row.owner).not.toBe('dead-process'); // the dead holder's row is the winner's now
  }, 60_000);

  it('frees the key once the holding process releases it', async () => {
    const key = `${PREFIX}release`;
    const holder = await probe(key, 300);
    expect(holder.took).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 1200)); // the holder has released and exited by now
    const next = await probe(key, 0);
    expect(next.took).toBe(true);
  }, 60_000);
});
