import { createQueue, createWorker, queueName, type AppQueue, type AppWorker, type QueueJob } from '../../shared/queue';
import { instrumentWorker, withJobContext } from '../../shared/log/jobs';
import { reportError } from '../../shared/error-tracking';
import { exportRunner, runLifecycle } from './lifecycle.service';

/**
 * 034 (MVP v1.30 §25 part 4, research R12): the tenant-lifecycle queue — one `export` job per requested export (job id =
 * export id) and the daily scheduler `platform:lifecycle` at 01:40 UTC. Started by `server.ts` only; Jest calls the
 * services directly.
 */
export const LIFECYCLE_QUEUE = queueName('tenant-lifecycle');
export const LIFECYCLE_JOB = 'platform:lifecycle';
export const LIFECYCLE_PATTERN = '40 1 * * *';
export const EXPORT_JOB = 'export';

/** What every job on this queue is created with - the queue and its worker both say it, because whichever starts first creates the queue. */
const QUEUE_DEFAULTS = { removeOnComplete: true, removeOnFail: 100 } as const;

let queue: AppQueue<Record<string, unknown>> | null = null;
let worker: AppWorker<Record<string, unknown>> | null = null;

export const lifecycleQueue = (): AppQueue<Record<string, unknown>> => {
  if (!queue) {
    queue = createQueue<Record<string, unknown>>(LIFECYCLE_QUEUE, { ...QUEUE_DEFAULTS });
  }
  return queue;
};

/** Queues the build of one export (two attempts; the builder itself marks a final failure). */
export const enqueueExport = async (exportId: string): Promise<void> => {
  await lifecycleQueue().add(EXPORT_JOB, { exportId }, { jobId: exportId, attempts: 2, backoff: { type: 'exponential', delay: 30_000 } });
};

const run = async (job: QueueJob<Record<string, unknown>>) => {
  if (job.name === EXPORT_JOB) {
    const runner = exportRunner();
    if (!runner) throw new Error('lifecycle: no export runner registered');
    return runner((job.data as { exportId: string }).exportId);
  }
  return runLifecycle(new Date());
};

export const startLifecycleJobs = async (): Promise<AppWorker<Record<string, unknown>>> => {
  await lifecycleQueue().upsertJobScheduler(LIFECYCLE_JOB, LIFECYCLE_PATTERN);
  if (!worker) {
    worker = instrumentWorker(createWorker<Record<string, unknown>>(LIFECYCLE_QUEUE, withJobContext(run), { concurrency: 1, queueDefaults: { ...QUEUE_DEFAULTS } }), 'tenant-lifecycle');
    worker.on('failed', (job, err) => void reportError(err ?? new Error('job failed without an error'), { extra: { queue: 'tenant-lifecycle', jobId: job?.id } }));
  }
  return worker;
};

export const closeLifecycle = async () => {
  const w = worker;
  const q = queue;
  worker = null;
  queue = null;
  await Promise.all([w?.close(), q?.close()]);
};
