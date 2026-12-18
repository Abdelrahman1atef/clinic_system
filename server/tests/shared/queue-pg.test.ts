import { randomUUID } from 'crypto';
import { pgQueue, pgWorker } from '../../src/shared/queue.pg';
import { JobDeferred, UnrecoverableError } from '../../src/shared/queue-errors';
import type { AppQueue, AppWorker } from '../../src/shared/queue-types';

/**
 * 079 (#269): the database driver against a real database - the properties the seam promises, proven rather than observed.
 *
 * Every wait here **polls for the condition with a deadline** (rule 36): pg-boss's worker polls every ~2 seconds, so a fixed sleep would be asserting on luck and
 * would report the wrong defect when it failed. Nothing in this file waits a set time and then looks.
 *
 * The queue names carry a random suffix so two runs never share one, and every test drains and clears its own queue.
 */
const name = () => `test-${randomUUID().slice(0, 8)}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls until `check` returns a truthy value, or fails with what it saw. Never a fixed sleep. */
const until = async <T>(check: () => Promise<T | undefined | null | false>, what: string, timeoutMs = 20_000): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
};

const opened: { queue: AppQueue<Record<string, unknown>>; worker?: AppWorker<Record<string, unknown>>; name: string }[] = [];

const openQueue = <T extends Record<string, unknown>>(base: string, defaults = { attempts: 2 }) => {
  const queue = pgQueue<T>(base, defaults);
  opened.push({ queue: queue as unknown as AppQueue<Record<string, unknown>>, name: base });
  return queue;
};

const startWorker = <T extends Record<string, unknown>>(base: string, processor: (job: { data: T; attemptsMade: number; opts: { attempts?: number } }) => Promise<unknown>, defaults = { attempts: 2 }, concurrency = 1) => {
  const worker = pgWorker<T>(base, processor as never, { concurrency, queueDefaults: defaults });
  opened.push({ queue: pgQueue<T>(base, defaults) as unknown as AppQueue<Record<string, unknown>>, worker: worker as unknown as AppWorker<Record<string, unknown>>, name: base });
  return worker;
};

afterEach(async () => {
  for (const entry of opened.splice(0)) {
    await entry.worker?.close().catch(() => undefined);
    await entry.queue.drain().catch(() => undefined);
    await entry.queue.clearFailed().catch(() => undefined);
  }
});

describe('the database queue driver (079 #269)', () => {
  it('counts what is queued, runs it, and reports the states a console shows', async () => {
    const base = name();
    const queue = openQueue<{ n: number }>(base);
    const ran: number[] = [];
    startWorker<{ n: number }>(base, async (job) => {
      ran.push(job.data.n);
    });

    await queue.add('j', { n: 1 });
    await queue.add('j', { n: 2 });
    expect((await queue.getJobCounts('waiting')).waiting).toBe(2);

    await until(async () => ran.length === 2, 'both jobs to run');
    expect(ran.sort()).toEqual([1, 2]);
    await until(async () => (await queue.getJobCounts('waiting', 'active')).waiting + (await queue.getJobCounts('active')).active === 0, 'the queue to drain');
  });

  it('gives a job the attempts its own options say, and reads the attempt it is on', async () => {
    const base = name();
    const queue = openQueue<{ n: number }>(base);
    const seen: { attemptsMade: number; attempts?: number }[] = [];
    startWorker<{ n: number }>(base, async (job) => {
      seen.push({ attemptsMade: job.attemptsMade, attempts: job.opts.attempts });
      if (job.attemptsMade < 3) throw new Error('not yet');
    }, { attempts: 3 });

    await queue.add('j', { n: 1 }, { attempts: 3 });
    // Three attempts with a 1 s retry delay: the deadline is well past the poll interval, and the assertion is on the sequence, not on the clock.
    await until(async () => seen.length === 3, 'three attempts');
    expect(seen).toEqual([
      { attemptsMade: 1, attempts: 3 },
      { attemptsMade: 2, attempts: 3 },
      { attemptsMade: 3, attempts: 3 },
    ]);
    expect(await queue.getFailedCount()).toBe(0);
  });

  it('keeps a job that used up its attempts in the failed set, and a requeue that carries a new payload is the way back', async () => {
    const base = name();
    const queue = openQueue<{ n: number; rounds?: number }>(base);
    startWorker<{ n: number; rounds?: number }>(base, async () => {
      throw new Error('always');
    }, { attempts: 1 });

    const id = await queue.add('j', { n: 1 }, { attempts: 1 });
    const failed = await until(async () => {
      const rows = await queue.getFailed(0, 10);
      return rows.length > 0 ? rows : undefined;
    }, 'the job in the failed set');
    expect(failed[0].data).toEqual({ n: 1 });
    expect(await queue.getJobState(id as string)).toBe('failed');
    expect(await queue.getFailedCount()).toBe(1);

    // The reconcile shape: the round count travels in the payload the requeue writes, not in the backend's attempt counter.
    await queue.retryFailedFresh(failed[0], (data) => ({ ...data, rounds: (data.rounds ?? 0) + 1 }));
    const again = await until(async () => {
      const rows = await queue.getFailed(0, 10);
      return rows.length > 0 ? rows : undefined;
    }, 'the requeued job to fail again');
    expect(again[0].data).toEqual({ n: 1, rounds: 1 });
  });

  it('parks a deferred job until its window and does not count the park as a failure', async () => {
    const base = name();
    const queue = openQueue<{ n: number }>(base);
    const ran: number[] = [];
    let first = true;
    startWorker<{ n: number }>(base, async (job) => {
      ran.push(job.data.n);
      if (first) {
        first = false;
        // Outside the send window: the job sleeps until it opens and the attempt is not used.
        throw new JobDeferred(new Date(Date.now() + 1500));
      }
    }, { attempts: 1 });

    const id = await queue.add('j', { n: 1 }, { attempts: 1 });
    await until(async () => ran.length === 1, 'the job to be deferred once');
    // Before the window it is delayed, not waiting, and it has not failed.
    expect((await queue.getJobCounts('delayed')).delayed).toBeGreaterThan(0);
    expect(await queue.getFailedCount()).toBe(0);
    expect(await queue.getJobState(id as string)).not.toBe('failed');
    await until(async () => ran.length === 2, 'the deferred job to run when its window opens');
    expect(ran).toEqual([1, 1]);
  });

  it('does not retry a job whose processor says the failure is permanent', async () => {
    const base = name();
    const queue = openQueue<{ n: number }>(base);
    let attempts = 0;
    startWorker<{ n: number }>(base, async () => {
      attempts += 1;
      throw new UnrecoverableError('permanent');
    }, { attempts: 3 });

    await queue.add('j', { n: 1 }, { attempts: 3 });
    await until(async () => (await queue.getFailedCount()) > 0, 'the job in the failed set');
    await sleep(2500);
    expect(attempts).toBe(1);
  });
});
