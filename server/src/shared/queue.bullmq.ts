import { Queue, Worker, type Job } from 'bullmq';
import { queueConnection } from './queue-connection';
import type { AppQueue, AppWorker, JobOptions, QueueCounts, QueueJob, WorkerOptions, JobProcessor } from './queue-types';

/**
 * 079 (#269): the hosted profile's queue, unchanged in behaviour - BullMQ over Redis, moved behind the seam so the local profile can run the database instead.
 *
 * Nothing here decides anything: every mapping is what the twelve queues already did when they imported BullMQ themselves.
 */
const asJob = <T>(job: Job<T>): QueueJob<T> => ({
  id: String(job.id),
  name: job.name,
  data: job.data,
  attemptsMade: job.attemptsMade,
  attemptsStarted: job.attemptsStarted,
  opts: { attempts: job.opts.attempts },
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
    async (job: Job<T>) => processor(asJob(job)),
    {
      connection: queueConnection(),
      concurrency: options.concurrency,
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
