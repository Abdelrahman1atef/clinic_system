import type { JobWithMetadata, PgBoss, QueueResult, SendOptions } from 'pg-boss';
import { env } from '../config/env';
import { hitWindow } from './rate-limit';
import { logger } from '../config/logger';
import { JobDeferred, UnrecoverableError } from './queue-errors';
import type { AppQueue, AppWorker, JobOptions, JobProcessor, QueueCounts, QueueJob, QueueJobInput, WorkerOptions } from './queue-types';

/**
 * 079 (#269): the local profile's queue - pg-boss on the database the clinic already has, so a clinic's own machine needs no Redis.
 *
 * **This connection is deliberately the widest one in the codebase, and it is not scoped the way the stores are.** It connects with
 * `DATABASE_BYPASS_URL ?? DATABASE_URL` because the queue is cross-tenant by nature: one worker drains every clinic's jobs, and a job's own module reads its
 * organisation through the bypass client and then runs as it. Tenant scoping here is the row-level-security path *inside* the job, not the connection.
 *
 * **The driver issues no statement of its own.** Every statement comes from pg-boss, which is constructed with `schema: 'pgboss'` and therefore works inside its
 * own schema and nothing else - counts, failed jobs, retries, drains and deletes all go through its API. That is the whole of the protection today, and it is
 * stated that way on purpose: this connection *could* reach a clinic table, because the role it uses is the bypass role. What is true is that nothing in this
 * module asks it to. `tests/architecture/queue-statement-source.test.ts` asserts exactly that sentence - no raw SQL in this file, pg-boss the only statement
 * source - and #279 records the end state this is not yet: a dedicated `app_queue` role with DML on `pgboss.*` only, which is what would make the connection
 * itself narrow rather than merely unused.
 *
 * Four things are not a rename from BullMQ, and each is written down where it happens:
 *
 * 1. **Expiry is a queue option.** `createQueue(name, { expireInSeconds })`, not a send option: a queue created without it holds a killed worker's job for the 900
 *    second default (#266 measured exactly that).
 * 2. **Retries are `retryLimit`/`retryDelay` at send time**, and a job that exhausts them goes to the dead-letter queue rather than staying in `failed`. BullMQ's
 *    retention of failed jobs is a count; pg-boss's is a time (`deleteAfterSeconds` on the dead-letter queue), so a count becomes {@link DEFAULT_DEAD_LETTER_SECONDS}
 *    - a bounded window either way, and the only retention pg-boss can express.
 * 3. **The provider rate limit is the shared Postgres limiter, not an in-process bucket.** `provider:<name>` is the same atomic window the request path uses, so
 *    three workers allow twenty calls a second between them rather than sixty. A local bucket would be a smoothing device at best; it is not the guarantee.
 * 4. **A parked job is a re-send.** `startAfter` replaces `moveToDelayed`: a processor that throws {@link JobDeferred} gets a fresh row at the window's opening and
 *    the row it was holding completes, so the attempt is not used.
 */
const QUEUE_EXPIRY_SECONDS = 15 * 60;
const DEFAULT_ATTEMPTS = 3;
/**
 * BullMQ's `removeOnFail: 1000` is a count and pg-boss has no count, so a failed job is kept for a time instead - a week on the low-volume queues, a day on the
 * high-volume ones, where a week of failures on a busy installation would be hundreds of thousands of rows in the database the clinic is also working in. The
 * count itself is restored by {@link trimDeadLetter}, which the daily cleanup runs.
 */
const DEFAULT_DEAD_LETTER_SECONDS = 7 * 24 * 3600;
const BUSY_DEAD_LETTER_SECONDS = 24 * 3600;
/** The queues that fail in bulk when something is wrong: a campaign's sends, the minute tick, an import's rows. */
const BUSY_QUEUES = ['messages', 'communication', 'campaigns', 'patient-imports'];
const deadLetterSecondsFor = (name: string) => (BUSY_QUEUES.some((base) => name.startsWith(base)) ? BUSY_DEAD_LETTER_SECONDS : DEFAULT_DEAD_LETTER_SECONDS);
/** pg-boss's own minimum for a dead-letter row is 60 seconds; anything shorter would delete a job before an operator could see it. */
const MIN_RETENTION_SECONDS = 60;

/** What a queue is created with. pg-boss creates a queue once and ignores later definitions, so both sides that can create it must say the same thing. */
interface QueueSettings {
  attempts: number;
  deadLetterSeconds: number;
}

let boss: PgBoss | null = null;
const created = new Set<string>();

const settingsOf = (name: string, defaults: JobOptions = {}): QueueSettings => {
  const retention = defaults.removeOnFail;
  return {
    attempts: defaults.attempts ?? DEFAULT_ATTEMPTS,
    deadLetterSeconds: typeof retention === 'object' && retention ? Math.max(MIN_RETENTION_SECONDS, Math.round(retention.age / 1000)) : deadLetterSecondsFor(name),
  };
};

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
const ensureQueue = async (name: string, settings: QueueSettings): Promise<PgBoss> => {
  const instance = await client();
  if (!created.has(name)) {
    await instance.createQueue(deadLetterOf(name), { expireInSeconds: QUEUE_EXPIRY_SECONDS, deleteAfterSeconds: settings.deadLetterSeconds });
    await instance.createQueue(name, {
      expireInSeconds: QUEUE_EXPIRY_SECONDS,
      retryLimit: Math.max(0, settings.attempts - 1),
      retryDelay: 1,
      deadLetter: deadLetterOf(name),
    });
    created.add(name);
  }
  return instance;
};

const asJob = <T>(queue: string, row: Pick<JobWithMetadata<T>, 'id' | 'name' | 'data' | 'retryCount' | 'retryLimit'>): QueueJob<T> => ({
  id: row.id,
  name: row.name ?? queue,
  data: row.data,
  // The attempt the worker is holding: `retryCount` rises by one each time a job is claimed after an attempt started, so the number BullMQ reported as
  // `attemptsMade` is this plus one, and the job's own limit is `retryLimit + 1` - read from the job, not from the queue's default, because a module may give one
  // job more attempts than its queue's default (the message queue gives four).
  attemptsMade: row.retryCount + 1,
  opts: { attempts: row.retryLimit + 1 },
});

const sendOptions = (options: JobOptions = {}, attempts: number): SendOptions => {
  const out: SendOptions = {
    retryLimit: Math.max(0, attempts - 1),
    retryDelay: Math.max(1, Math.round((options.backoff?.delay ?? 1000) / 1000)),
    retryBackoff: options.backoff?.type === 'exponential',
  };
  if (options.delay) out.startAfter = Math.max(1, Math.round(options.delay / 1000));
  if (options.jobId !== undefined) out.singletonKey = options.jobId;
  if (options.priority !== undefined) out.priority = options.priority;
  return out;
};

export const pgQueue = <T>(name: string, defaults: JobOptions = {}): AppQueue<T> => {
  const settings = settingsOf(name, defaults);
  const attemptsOf = (options?: JobOptions) => options?.attempts ?? settings.attempts;
  const dead = deadLetterOf(name);

  return {
    add: async (_jobName, data, options) => {
      const instance = await ensureQueue(name, settings);
      const id = await instance.send(name, data as object, sendOptions(options, attemptsOf(options)));
      return id ?? undefined;
    },
    addBulk: async (jobs: QueueJobInput<T>[]) => {
      if (jobs.length === 0) return;
      const instance = await ensureQueue(name, settings);
      await instance.insert(
        name,
        jobs.map((job) => ({ name: job.name, data: job.data as object, ...sendOptions(job.options, attemptsOf(job.options)) })),
      );
    },
    upsertJobScheduler: async (jobName, pattern, options) => {
      const instance = await ensureQueue(name, settings);
      // `schedule` upserts on (name, key), so a restart or a second server keeps one entry - the same promise `upsertJobScheduler` makes on BullMQ.
      await instance.schedule(name, pattern, { name: jobName } as object, { retryLimit: Math.max(0, (options?.attempts ?? settings.attempts) - 1) });
    },
    getJobCounts: async (...states) => {
      const instance = await ensureQueue(name, settings);
      const wanted = states.length ? states : (['waiting', 'active', 'delayed', 'failed'] as (keyof QueueCounts)[]);
      const [row] = await instance.getQueues([name]);
      const out: QueueCounts = { waiting: 0, active: 0, delayed: 0, failed: 0 };
      const counts: QueueCounts = {
        // pg-boss's "queued" is created + retry + deferred + blocked; what a console means by waiting is the part of it that can run now.
        waiting: row?.readyCount ?? 0,
        active: row?.activeCount ?? 0,
        delayed: row?.deferredCount ?? 0,
        failed: row?.failedCount ?? 0,
      };
      for (const state of wanted) out[state] = counts[state];
      return out;
    },
    getFailed: async (start, end) => {
      const instance = await ensureQueue(name, settings);
      const limit = Math.max(0, end - start + 1);
      const rows = await instance.findJobs<T>(dead, { where: { state: 'failed' }, orderBy: { createdOn: 'asc' }, limit });
      return rows.slice(start).map((row) => asJob<T>(name, row));
    },
    getJobState: async (id) => {
      const instance = await ensureQueue(name, settings);
      // A job that used up its attempts is in the dead-letter queue, which is the one place the audit durability case looks for it.
      for (const queue of [name, dead]) {
        const [row] = await instance.findJobs(queue, { where: { id }, limit: 1 });
        if (row) return row.state;
      }
      return undefined;
    },
    getFailedCount: async () => {
      const instance = await ensureQueue(name, settings);
      const [row] = await instance.getQueues([dead]);
      return row?.failedCount ?? 0;
    },
    retryFailed: async (job) => {
      const instance = await ensureQueue(name, settings);
      // pg-boss can put a failed job back in place: `retry` moves it to `retry` and gives it one more attempt, which is what the console's retry means and what
      // BullMQ's `retry('failed')` does. Its `retryCount` is not reset, so a job that keeps failing keeps failing.
      await instance.retry(dead, job.id);
    },
    retryFailedFresh: async (job, transform) => {
      const instance = await ensureQueue(name, settings);
      const [row] = await instance.findJobs<T>(dead, { where: { id: job.id }, limit: 1 });
      if (!row) return;
      // The transformed payload goes out in the send itself, and only then is the dead-letter row removed - so "back in the queue" and "rounds + 1" are one write,
      // and a crash between the two leaves the job either not requeued or requeued with the count already raised, never the other way round.
      await instance.send(name, (transform ? transform(row.data) : row.data) as object, sendOptions({ attempts: (job.opts.attempts ?? settings.attempts) }, job.opts.attempts ?? settings.attempts));
      await instance.deleteJob(dead, job.id);
    },
    waitUntilReady: async () => {
      await ensureQueue(name, settings);
    },
    drain: async () => {
      const instance = await ensureQueue(name, settings);
      await instance.deleteQueuedJobs(name);
    },
    clearFailed: async () => {
      const instance = await ensureQueue(name, settings);
      await instance.deleteStoredJobs(dead);
    },
    close: async () => undefined,
  };
};

export const pgWorker = <T>(name: string, processor: JobProcessor<T>, options: WorkerOptions = {}): AppWorker<T> => {
  const settings = settingsOf(name, options.queueDefaults);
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
    const instance = await ensureQueue(name, settings);
    await instance.work<T, unknown, { includeMetadata: true; batchSize: 1; localConcurrency: number }>(
      name,
      { includeMetadata: true, batchSize: 1, localConcurrency: Math.max(1, options.concurrency ?? 1) },
      async (rows: JobWithMetadata<T>[]) => {
        for (const row of rows) {
          const job = asJob<T>(name, row);
          emit('active', job);
          try {
            await acquire();
            await processor(job);
            emit('completed', job);
          } catch (error) {
            if (error instanceof JobDeferred) {
              // The send window: a fresh row at the window's opening, and the row this worker holds completes without using an attempt. The remaining attempts
              // travel with it, so parking a job does not hand it a new budget.
              const remaining = Math.max(0, (row.retryLimit ?? 0) - row.retryCount);
              await instance.send(name, row.data as object, {
                retryLimit: remaining,
                retryDelay: Math.max(1, row.retryDelay ?? 1),
                retryBackoff: row.retryBackoff ?? false,
                startAfter: Math.max(1, Math.ceil((error.retryAt.getTime() - Date.now()) / 1000)),
                ...(row.singletonKey ? { singletonKey: row.singletonKey } : {}),
              });
              emit('completed', job);
              continue;
            }
            if (error instanceof UnrecoverableError) {
              // A permanent failure, or the last attempt the module allows: the job is done, not retried. pg-boss retries anything a handler throws, so the only
              // way to say "never again" is to return normally - the module has already recorded why in its own row.
              emit('failed', job, error);
              emit('completed', job);
              continue;
            }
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

/**
 * Deletes the dead-letter rows beyond the newest `keep` of a queue, oldest first - the count bound BullMQ had (`removeOnFail: 1000`) and pg-boss cannot express.
 * Runs from the daily cleanup; a failure is the caller's to log, never a reason to fail the cleanup.
 */
export const trimDeadLetter = async (name: string, keep = 1000): Promise<number> => {
  const instance = await client();
  const rows = await instance.findJobs(deadLetterOf(name), { where: { state: 'failed' }, orderBy: { createdOn: 'asc' }, limit: 100_000 });
  const excess = rows.slice(0, Math.max(0, rows.length - keep));
  if (excess.length === 0) return 0;
  await instance.deleteJob(deadLetterOf(name), excess.map((row) => row.id));
  return excess.length;
};
