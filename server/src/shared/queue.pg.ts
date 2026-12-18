import type { PgBoss } from 'pg-boss';
import { env } from '../config/env';
import { bypassDb } from '../config/db-bypass';
import { hitWindow } from './rate-limit';
import { logger } from '../config/logger';
import type { AppQueue, AppWorker, JobOptions, JobProcessor, QueueCounts, QueueJob, WorkerOptions } from './queue-types';

/**
 * 079 (#269): the local profile's queue - pg-boss on the database the clinic already has, so a clinic's own machine needs no Redis.
 *
 * Four things are not a rename from BullMQ, and each is written down where it happens:
 *
 * 1. **Expiry is a queue option.** `createQueue(name, { expireInSeconds })`, not a send option: a queue created without it holds a killed worker's job for the 900
 *    second default (#266 measured exactly that).
 * 2. **Retries are `retryLimit`/`retryDelay` at send time**, and a job that exhausts them goes to the dead-letter queue rather than staying in `failed`. The 14-day
 *    retention the audit queue relies on is `deleteAfterSeconds` on that dead-letter row.
 * 3. **The provider rate limit is the shared Postgres limiter, not an in-process bucket.** `provider:<name>` is the same atomic window the request path uses, so
 *    three workers allow twenty calls a second between them rather than sixty. A local bucket would be a smoothing device at best; it is not the guarantee.
 * 4. **A parked job is a re-send.** `startAfter` replaces `moveToDelayed`, which is why the driver hands the module a job it can re-add rather than a token.
 */
const QUEUE_EXPIRY_SECONDS = 15 * 60;
const DEFAULT_RETRY_LIMIT = 3;
const DEFAULT_RETRY_DELAY_SECONDS = 1;

let boss: PgBoss | null = null;
const created = new Set<string>();

const client = async (): Promise<PgBoss> => {
  if (boss) return boss;
  // Loaded on demand: `pg-boss` is ESM-only, and a static import puts it in the module graph of every file that imports the facade - including a Jest run that will
  // never use this driver, which then fails to load the package at all.
  const { PgBoss } = await import('pg-boss');
  const connectionString = env.DATABASE_BYPASS_URL ?? env.DATABASE_URL;
  const instance = new PgBoss({
    connectionString,
    schema: 'pgboss',
    // One process supervises and schedules in the hosted profile's shape; a clinic install runs one API container, so it does both.
    supervise: true,
    schedule: true,
  });
  instance.on('error', (error: Error) => logger.error('pg-boss error', { message: error.message }));
  await instance.start();
  boss = instance;
  return instance;
};

const deadLetterOf = (name: string) => `${name}.dead`;

/** Creates the queue (and its dead-letter queue) once per process; every later call is a no-op. */
const ensureQueue = async (name: string, attempts: number): Promise<PgBoss> => {
  const instance = await client();
  if (!created.has(name)) {
    await instance.createQueue(deadLetterOf(name), { expireInSeconds: QUEUE_EXPIRY_SECONDS });
    await instance.createQueue(name, {
      expireInSeconds: QUEUE_EXPIRY_SECONDS,
      retryLimit: Math.max(0, attempts - 1),
      retryDelay: DEFAULT_RETRY_DELAY_SECONDS,
      deadLetter: deadLetterOf(name),
    });
    created.add(name);
  }
  return instance;
};

const asJob = <T>(queue: string, row: { id: string; name: string; data: T; retrycount: number; retrylimit: number }): QueueJob<T> => ({
  id: row.id,
  name: row.name ?? queue,
  data: row.data,
  attemptsMade: row.retrycount + 1,
  attemptsStarted: row.retrycount + 1,
  opts: { attempts: row.retrylimit + 1 },
});

export const pgQueue = <T>(name: string, defaults: JobOptions = {}): AppQueue<T> => {
  const attemptsOf = (options?: JobOptions) => options?.attempts ?? defaults.attempts ?? DEFAULT_RETRY_LIMIT;

  return {
    add: async (_jobName, data, options) => {
      const instance = await ensureQueue(name, attemptsOf(options));
      const delaySeconds = options?.delay ? Math.max(1, Math.round(options.delay / 1000)) : undefined;
      const retention = options?.removeOnFail ?? defaults.removeOnFail;
      const deleteAfterSeconds = typeof retention === 'object' && retention ? Math.max(60, Math.round(retention.age / 1000)) : undefined;
      const id = await instance.send(name, data as object, {
        retryLimit: Math.max(0, attemptsOf(options) - 1),
        retryDelay: DEFAULT_RETRY_DELAY_SECONDS,
        retryBackoff: options?.backoff?.type === 'exponential' || defaults.backoff?.type === 'exponential',
        startAfter: delaySeconds,
        // The idempotency key: two sends with the same id are one job, the way BullMQ's `jobId` behaved.
        singletonKey: options?.jobId,
        deleteAfterSeconds,
      });
      return id ?? undefined;
    },
    upsertJobScheduler: async (jobName, pattern, options) => {
      const instance = await ensureQueue(name, options?.attempts ?? defaults.attempts ?? DEFAULT_RETRY_LIMIT);
      await instance.schedule(name, pattern, { name: jobName } as object);
    },
    getJobCounts: async (...states) => {
      const wanted = states.length ? states : (['waiting', 'active', 'delayed', 'failed'] as (keyof QueueCounts)[]);
      const rows = await bypassDb.$queryRaw<{ state: string; n: bigint }[]>`
        SELECT state, count(*) AS n FROM pgboss.job WHERE name = ${name} AND state = ANY(${wanted as unknown as string[]}) GROUP BY state`;
      const out: QueueCounts = { waiting: 0, active: 0, delayed: 0, failed: 0 };
      for (const row of rows) if (row.state in out) out[row.state as keyof QueueCounts] = Number(row.n);
      return out;
    },
    getFailed: async (start, end) => {
      const rows = await bypassDb.$queryRaw<{ id: string; name: string; data: T; retrycount: number; retrylimit: number }[]>`
        SELECT id::text, name, data, retrycount, retrylimit FROM pgboss.job
        WHERE name = ${deadLetterOf(name)} AND state = 'failed'
        ORDER BY created_on ASC LIMIT ${Math.max(0, end - start + 1)}`;
      return rows.map((row) => asJob<T>(name, row));
    },
    getJobState: async (id) => {
      const [row] = await bypassDb.$queryRaw<{ state: string }[]>`SELECT state FROM pgboss.job WHERE id = ${id}::uuid`;
      return row?.state;
    },
    getFailedCount: async () => {
      const [row] = await bypassDb.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM pgboss.job WHERE name = ${deadLetterOf(name)} AND state = 'failed'`;
      return Number(row.n);
    },
    retryFailed: async (job) => {
      // pg-boss cannot requeue in place: the dead-letter row is re-sent to the live queue and then deleted. `retryLimit` is what is left of the job's attempts, so
      // a console retry does not hand a job a fresh budget it was never given.
      const instance = await ensureQueue(name, DEFAULT_RETRY_LIMIT);
      const [row] = await bypassDb.$queryRaw<{ data: T }[]>`SELECT data FROM pgboss.job WHERE id = ${job.id}::uuid`;
      if (!row) return;
      const left = Math.max(0, (job.opts.attempts ?? DEFAULT_RETRY_LIMIT) - job.attemptsMade);
      await instance.send(name, row.data as object, { retryLimit: left });
      await bypassDb.$executeRaw`DELETE FROM pgboss.job WHERE id = ${job.id}::uuid`;
    },
    retryFailedFresh: async (job, transform) => {
      const instance = await ensureQueue(name, DEFAULT_RETRY_LIMIT);
      const [row] = await bypassDb.$queryRaw<{ data: T }[]>`SELECT data FROM pgboss.job WHERE id = ${job.id}::uuid`;
      if (!row) return;
      // The transformed payload goes out in the send itself, then the dead-letter row is removed - so "back in the queue" and "rounds + 1" are one write, and a
      // crash between the two leaves the job either not requeued or requeued with the count already raised, never the other way round.
      await instance.send(name, (transform ? transform(row.data) : row.data) as object, { retryLimit: (job.opts.attempts ?? DEFAULT_RETRY_LIMIT) - 1 });
      await bypassDb.$executeRaw`DELETE FROM pgboss.job WHERE id = ${job.id}::uuid`;
    },
    waitUntilReady: async () => {
      await client();
    },
    drain: async () => {
      await bypassDb.$executeRaw`DELETE FROM pgboss.job WHERE name = ${name} AND state IN ('created', 'retry')`;
    },
    clearFailed: async (limit = 1000) => {
      await bypassDb.$executeRaw`DELETE FROM pgboss.job WHERE id IN (
        SELECT id FROM pgboss.job WHERE name = ${deadLetterOf(name)} AND state = 'failed' ORDER BY created_on ASC LIMIT ${limit})`;
    },
    close: async () => undefined,
  };
};

export const pgWorker = <T>(name: string, processor: JobProcessor<T>, options: WorkerOptions = {}): AppWorker<T> => {
  const listeners: { event: 'active' | 'failed' | 'completed' | 'error'; fn: (job: QueueJob<T> | undefined, error?: Error) => void }[] = [];
  let stopped = false;

  const emit = (event: 'active' | 'failed' | 'completed' | 'error', job?: QueueJob<T>, error?: Error) => {
    for (const listener of listeners) if (listener.event === event) listener.fn(job, error);
  };

  const acquire = async (): Promise<void> => {
    // The shared window, not a local bucket: twenty provider calls a second across every worker, enforced by the same atomic statement the request path uses.
    const window = options.limiter;
    if (!window) return;
    const result = await hitWindow(`provider:${name}`, window.max, Math.max(1, Math.round(window.duration / 1000)));
    if (!result.allowed) await new Promise((resolve) => setTimeout(resolve, result.resetSeconds * 1000));
  };

  const started = (async () => {
    const instance = await ensureQueue(name, DEFAULT_RETRY_LIMIT);
    await instance.work<T>(
      name,
      { localConcurrency: options.concurrency ?? 1, batchSize: 1 } as never,
      async (jobs: { id: string; name: string; data: T; retryCount: number }[]) => {
        for (const row of jobs) {
          // `retryCount` is the attempt the worker is holding (pg-boss raises it each time the job is claimed after a previous attempt started), so the attempt
          // the module sees is that plus one - the same number BullMQ reported as `attemptsMade`. `opts.attempts` comes from the queue's own default, which is
          // the only place pg-boss keeps the limit outside a `JobWithMetadata`.
          const job: QueueJob<T> = {
            id: row.id,
            name: row.name ?? name,
            data: row.data,
            attemptsMade: row.retryCount + 1,
            attemptsStarted: row.retryCount + 1,
            opts: { attempts: DEFAULT_RETRY_LIMIT },
          };
          emit('active', job);
          try {
            await acquire();
            await processor(job);
            emit('completed', job);
          } catch (error) {
            emit('failed', job, error as Error);
            throw error;
          }
        }
      },
    );
  })();

  const handle: AppWorker<T> = {
    on: (event, listener) => {
      listeners.push({ event, fn: listener });
      return handle;
    },
    close: async () => {
      if (stopped) return;
      stopped = true;
      await started.catch(() => undefined);
      const instance = boss;
      if (instance) await instance.offWork(name).catch(() => undefined);
    },
  };
  return handle;
};
