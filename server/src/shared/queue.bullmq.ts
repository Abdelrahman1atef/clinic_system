import { DelayedError, Queue, Worker, type Job } from 'bullmq';
import { queueConnection } from './queue-connection';
import { JobDeferred } from './queue-errors';
import type { AppQueue, AppWorker, JobOptions, JobOptionsSeen, QueueCounts, QueueJob, QueueJobInput, WorkerOptions, JobProcessor } from './queue-types';

/**
 * 079 (#269): the hosted profile's queue, unchanged in behaviour - BullMQ over Redis, moved behind the seam so the local profile can run the database instead.
 *
 * Nothing here decides anything: every mapping is what the twelve queues already did when they imported BullMQ themselves. The two seam errors are the only
 * translation, and it is one-directional: an `UnrecoverableError` is BullMQ's own class extended, so it passes through untouched; a `JobDeferred` becomes the
 * `moveToDelayed` + `DelayedError` pair BullMQ requires, which is the only way its delayed set can be reached.
 */
/**
 * BullMQ's backoff is either a bare number (a fixed delay) or a named strategy; the seam reports the pair. A strategy name the seam cannot write - BullMQ accepts any
 * string there, and only a job queued outside the seam could carry one - comes back as `fixed`, which keeps the delay it will actually wait.
 */
const asBackoff = (backoff: number | { type: string; delay?: number } | undefined): JobOptionsSeen['backoff'] => {
  if (backoff === undefined) return undefined;
  if (typeof backoff === 'number') return { type: 'fixed', delay: backoff };
  return { type: backoff.type === 'exponential' ? 'exponential' : 'fixed', delay: backoff.delay ?? 0 };
};

const asJob = <T>(job: Job<T>): QueueJob<T> => ({
  id: String(job.id),
  name: job.name,
  data: job.data,
  attemptsMade: job.attemptsMade,
  // Everything the caller set is already on `job.opts`. This used to copy only `attempts` and `priority`, so a job's idempotency key and its backoff came back as
  // `undefined` from the hosted profile while the database driver was about to report both - the divergence that `tests/communication/worker.test.ts` catches.
  opts: { jobId: job.opts.jobId, attempts: job.opts.attempts, backoff: asBackoff(job.opts.backoff), priority: job.opts.priority },
});

const asBullOptions = (options: JobOptions = {}): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  if (options.jobId !== undefined) out.jobId = options.jobId;
  if (options.delay !== undefined) out.delay = options.delay;
  if (options.attempts !== undefined) out.attempts = options.attempts;
  if (options.backoff !== undefined) out.backoff = options.backoff;
  if (options.removeOnComplete !== undefined) out.removeOnComplete = options.removeOnComplete;
  if (options.removeOnFail !== undefined) out.removeOnFail = options.removeOnFail;
  if (options.priority !== undefined) out.priority = options.priority;
  return out;
};

export const bullQueue = <T>(name: string, defaultJobOptions: JobOptions = {}): AppQueue<T> => {
  let queue: Queue<T> | null = null;
  const handle = (): Queue<T> => {
    if (!queue) queue = new Queue<T>(name, { connection: queueConnection(), defaultJobOptions: asBullOptions(defaultJobOptions) as never });
    return queue;
  };

  return {
    add: async (jobName, data, options) => {
      const job = await handle().add(jobName as never, data as never, asBullOptions(options) as never);
      return job?.id;
    },
    addBulk: async (jobs: QueueJobInput<T>[]) => {
      if (jobs.length === 0) return;
      await handle().addBulk(jobs.map((job) => ({ name: job.name, data: job.data, opts: asBullOptions(job.options) })) as never);
    },
    upsertJobScheduler: async (jobName, pattern, options) => {
      await handle().upsertJobScheduler(jobName as never, { pattern }, { name: jobName, opts: options?.attempts ? { attempts: options.attempts } : undefined } as never);
    },
    getJobCounts: async (...states) => {
      const wanted = states.length ? states : (['waiting', 'active', 'delayed', 'failed'] as (keyof QueueCounts)[]);
      const counts = await handle().getJobCounts(...(wanted as never[]));
      const out: QueueCounts = { waiting: 0, active: 0, delayed: 0, failed: 0 };
      for (const state of wanted) out[state] = (counts as Record<string, number>)[state] ?? 0;
      return out;
    },
    getFailed: async (start, end) => (await handle().getFailed(start, end)).map(asJob),
    getJobState: async (id) => {
      const job = await handle().getJob(id);
      return job ? job.getState() : undefined;
    },
    getFailedCount: async () => (await handle().getJobCounts('failed')).failed ?? 0,
    getJob: async (id) => {
      const job = await handle().getJob(id);
      return job ? asJob(job) : undefined;
    },
    getJobs: async (state, start = 0, end = -1) => (await handle().getJobs((Array.isArray(state) ? state : [state]) as never, start, end)).map(asJob),
    getJobScheduler: async (name) => {
      const schedulers = await handle().getJobSchedulers(0, -1);
      const found = schedulers.find((scheduler) => scheduler.id === name || scheduler.name === name);
      // A scheduler BullMQ knows but reports without a pattern is not a schedule this seam can describe, so it reads as absent rather than as an empty pattern.
      return found?.pattern ? { pattern: found.pattern } : undefined;
    },
    getJobSchedulersCount: async () => handle().getJobSchedulersCount(),
    removeJobScheduler: async (name) => {
      await handle().removeJobScheduler(name);
    },
    obliterate: async (options) => {
      await handle().obliterate({ force: options?.force ?? true });
    },
    retryFailed: async (job) => {
      const found = await handle().getJob(job.id);
      await found?.retry('failed');
    },
    retryFailedFresh: async (job, transform) => {
      const found = await handle().getJob(job.id);
      if (!found) return;
      // The payload is rewritten **before** the retry, so the count and the requeue are one write: a crash between them cannot leave a job back in the queue with
      // its old count.
      if (transform) await found.updateData(transform(found.data));
      await found.retry('failed', { resetAttemptsMade: true });
    },
    waitUntilReady: async () => {
      await handle().waitUntilReady();
    },
    drain: async () => {
      await handle().drain(true);
    },
    clearFailed: async (limit = 1000) => {
      await handle().clean(0, limit, 'failed');
    },
    close: async () => {
      const current = queue;
      queue = null;
      await current?.close().catch(() => undefined);
    },
  };
};

export const bullWorker = <T>(name: string, processor: JobProcessor<T>, options: WorkerOptions = {}): AppWorker<T> => {
  const worker = new Worker<T>(
    name,
    async (job: Job<T>, token?: string) => {
      try {
        return await processor(asJob(job));
      } catch (error) {
        // The send window: the job sleeps until it opens and the attempt is not used. BullMQ can only express that by moving the job to its delayed set with the
        // token it handed this run, then having the processor throw `DelayedError` - so the seam's one error becomes these two calls, here and nowhere else.
        if (error instanceof JobDeferred) {
          await job.moveToDelayed(error.retryAt.getTime(), token);
          throw new DelayedError();
        }
        // `UnrecoverableError` extends BullMQ's own class, so it needs no translation at all: BullMQ sees its class and does not retry.
        throw error;
      }
    },
    {
      connection: queueConnection(),
      // Omitted when the caller did not set it, never passed as `undefined`: BullMQ merges its defaults with `Object.assign({ concurrency: 1, ... }, opts)`,
      // so an explicit `undefined` OVERWRITES the default 1, and the constructor's concurrency setter then throws "concurrency must be a finite number
      // greater than 0". `WorkerOptions.concurrency` is optional at this seam, so a worker built without it must get BullMQ's own default - which is
      // what the database driver already does (`queue.pg.ts`: `Math.max(1, options.concurrency ?? 1)`), and the two drivers have to answer the same way.
      // Found by `tests/queue/installation-isolation.test.ts` on its first execution (#612).
      ...(options.concurrency !== undefined ? { concurrency: options.concurrency } : {}),
      // BullMQ's own rate limiter, which is the hosted profile's guarantee. The local profile's equivalent is the shared Postgres window in `queue.pg.ts`.
      ...(options.limiter ? { limiter: { max: options.limiter.max, duration: options.limiter.duration } } : {}),
    },
  );
  const handle: AppWorker<T> = {
    on: (event, listener) => {
      worker.on(event as never, ((job: Job<T> | undefined, err?: Error) => listener(job ? asJob(job) : undefined, err)) as never);
      return handle;
    },
    close: async () => {
      await worker.close().catch(() => undefined);
    },
  };
  return handle;
};
