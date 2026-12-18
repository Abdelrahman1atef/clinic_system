/**
 * 079 (#269): the database queue driver, checked against a real database.
 *
 * **Why this is a script and not a Jest test.** `pg-boss` is ESM-only, and Jest's CJS runtime cannot load it: `await import('pg-boss')` inside `client()` throws
 * `createRequireEsmError` under Jest while the same import works under plain Node 22 (`require(esm)` is supported there since 22.12, but Jest's module registry
 * is not Node's). The seam keeps the import dynamic so the hosted profile never loads the package at all - so this file runs under `tsx`, outside Jest, and the
 * rest of the suite stays free of the dependency. CI needs a step for it; until that step exists, this is a check a person runs, not a gate.
 *
 * Every wait polls for the condition with a deadline (rule 36): pg-boss's worker polls every ~2 seconds, so a fixed sleep would be asserting on luck.
 *
 *   cd server && DATABASE_URL=... npx tsx scripts/queue-driver-check.ts
 */
import { randomUUID } from 'crypto';
import { pgQueue, pgWorker } from '../src/shared/queue.pg';
import { JobDeferred, UnrecoverableError } from '../src/shared/queue-errors';
import type { AppQueue, AppWorker } from '../src/shared/queue-types';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const failures: string[] = [];
let checks = 0;

const check = (what: string, ok: boolean, detail?: unknown) => {
  checks += 1;
  if (ok) {
    console.log(`  ok  ${what}`);
    return;
  }
  failures.push(what);
  console.log(`  FAIL ${what}${detail === undefined ? '' : ` - ${JSON.stringify(detail)}`}`);
};

/** Polls until `probe` returns something truthy, or fails the check with what it last saw. Never a fixed sleep. */
const until = async <T>(what: string, probe: () => Promise<T | undefined | null | false>, timeoutMs = 20_000): Promise<T | undefined> => {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  for (;;) {
    const value = await probe();
    if (value) return value;
    last = value;
    if (Date.now() > deadline) {
      check(what, false, { timedOut: true, last });
      return undefined;
    }
    await sleep(100);
  }
};

const opened: { queue: AppQueue<Record<string, unknown>>; worker?: AppWorker<Record<string, unknown>> }[] = [];

const openQueue = <T extends Record<string, unknown>>(base: string, defaults = { attempts: 2 }): AppQueue<T> => {
  const queue = pgQueue<T>(base, defaults);
  opened.push({ queue: queue as unknown as AppQueue<Record<string, unknown>> });
  return queue;
};

const startWorker = <T extends Record<string, unknown>>(base: string, processor: (job: { data: T; attemptsMade: number; opts: { attempts?: number } }) => Promise<unknown>, defaults = { attempts: 2 }) => {
  const worker = pgWorker<T>(base, processor as never, { concurrency: 1, queueDefaults: defaults });
  opened.push({ queue: pgQueue<T>(base, defaults) as unknown as AppQueue<Record<string, unknown>>, worker: worker as unknown as AppWorker<Record<string, unknown>> });
};

const cleanup = async () => {
  for (const entry of opened.splice(0)) {
    await entry.worker?.close().catch(() => undefined);
    await entry.queue.drain().catch(() => undefined);
    await entry.queue.clearFailed().catch(() => undefined);
  }
};

const run = async () => {
  const unique = () => `check-${randomUUID().slice(0, 8)}`;

  // 1. the counts a console reads, and the run itself
  {
    const base = unique();
    console.log('counts and completion');
    const queue = openQueue<{ n: number }>(base);
    const ran: number[] = [];
    // Counted before the worker exists, so the assertion is about the queue rather than about how fast a worker drains it.
    await queue.add('j', { n: 1 });
    await queue.add('j', { n: 2 });
    check('two queued jobs read as two waiting', (await queue.getJobCounts('waiting')).waiting === 2);
    startWorker<{ n: number }>(base, async (job) => {
      ran.push(job.data.n);
    });
    await until('both jobs run', async () => ran.length === 2);
    check('both ran', ran.sort().join() === '1,2', ran);
    await until('the queue empties', async () => (await queue.getJobCounts('waiting', 'active')).waiting === 0);
    await cleanup();
  }

  // 2. the attempts a job gets and the attempt number it sees
  {
    const base = unique();
    console.log('attempts');
    const queue = openQueue<{ n: number }>(base, { attempts: 3 });
    const seen: { attemptsMade: number; attempts?: number }[] = [];
    startWorker<{ n: number }>(base, async (job) => {
      seen.push({ attemptsMade: job.attemptsMade, attempts: job.opts.attempts });
      if (job.attemptsMade < 3) throw new Error('not yet');
    }, { attempts: 3 });
    await queue.add('j', { n: 1 }, { attempts: 3 });
    await until('three attempts', async () => seen.length === 3);
    check(
      'three attempts, numbered 1/2/3, each knowing its own limit',
      JSON.stringify(seen) === JSON.stringify([{ attemptsMade: 1, attempts: 3 }, { attemptsMade: 2, attempts: 3 }, { attemptsMade: 3, attempts: 3 }]),
      seen,
    );
    check('a job that succeeded on its last attempt is not in the failed set', (await queue.getFailedCount()) === 0);
    await cleanup();
  }

  // 3. a job that used up its attempts, and the requeue that carries a new payload
  {
    const base = unique();
    console.log('failed set and requeue');
    const queue = openQueue<{ n: number; rounds?: number }>(base, { attempts: 1 });
    startWorker<{ n: number; rounds?: number }>(base, async () => {
      throw new Error('always');
    }, { attempts: 1 });
    const id = await queue.add('j', { n: 1 }, { attempts: 1 });
    const failed = await until('the job in the failed set', async () => {
      const rows = await queue.getFailed(0, 10);
      return rows.length > 0 ? rows : undefined;
    });
    check('the failed job carries its payload', JSON.stringify(failed?.[0]?.data) === JSON.stringify({ n: 1 }), failed?.[0]?.data);
    check('its state reads failed', (await queue.getJobState(id as string)) === 'failed');
    check('the failed count is one', (await queue.getFailedCount()) === 1);
    if (failed?.[0]) {
      await queue.retryFailedFresh(failed[0], (data) => ({ ...data, rounds: (data.rounds ?? 0) + 1 }));
      const again = await until('the requeued job to fail again', async () => {
        const rows = await queue.getFailed(0, 10);
        return rows.length > 0 ? rows : undefined;
      });
      check('the round count travelled in the payload the requeue wrote', JSON.stringify(again?.[0]?.data) === JSON.stringify({ n: 1, rounds: 1 }), again?.[0]?.data);
    }
    await cleanup();
  }

  // 4. a deferred job waits for its window without using an attempt
  {
    const base = unique();
    console.log('deferral');
    const queue = openQueue<{ n: number }>(base, { attempts: 1 });
    const ran: number[] = [];
    let first = true;
    startWorker<{ n: number }>(base, async (job) => {
      ran.push(job.data.n);
      if (first) {
        first = false;
        throw new JobDeferred(new Date(Date.now() + 1500));
      }
    }, { attempts: 1 });
    const id = await queue.add('j', { n: 1 }, { attempts: 1 });
    await until('the job to be deferred once', async () => ran.length === 1);
    const counts = await queue.getJobCounts('delayed', 'failed');
    check('the parked job reads as delayed', counts.delayed > 0, counts);
    check('the park is not a failure', counts.failed === 0, counts);
    check('its state is not failed', (await queue.getJobState(id as string)) !== 'failed');
    await until('the deferred job to run when its window opens', async () => ran.length === 2);
    check('it ran twice, once before its window and once after', ran.join() === '1,1', ran);
    await cleanup();
  }

  // 5. a permanent failure is not retried
  {
    const base = unique();
    console.log('permanent failure');
    const queue = openQueue<{ n: number }>(base, { attempts: 3 });
    let attempts = 0;
    startWorker<{ n: number }>(base, async () => {
      attempts += 1;
      throw new UnrecoverableError('permanent');
    }, { attempts: 3 });
    await queue.add('j', { n: 1 }, { attempts: 3 });
    await until('the job in the failed set', async () => (await queue.getFailedCount()) > 0);
    await sleep(2500);
    check('it was attempted once, not three times', attempts === 1, attempts);
    await cleanup();
  }

  console.log(`\n${checks - failures.length}/${checks} checks passed`);
  if (failures.length) {
    console.log('failed:', failures.join('; '));
    process.exit(1);
  }
  process.exit(0);
};

run().catch(async (error) => {
  console.error('queue driver check threw:', error);
  await cleanup().catch(() => undefined);
  process.exit(1);
});
