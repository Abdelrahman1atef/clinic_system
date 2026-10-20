import { Queue, Worker, type Job } from 'bullmq';
import { queueConnection, queueName } from '../../shared/queue';
import { instrumentWorker, withJobContext } from '../../shared/log/jobs';
import { reportError } from '../../shared/error-tracking';
import { exportRunner, runLifecycle } from './lifecycle.run';
import './lifecycle.steps';

/**
 * 034 (MVP v1.30 §25 part 4, research R12): the tenant-lifecycle queue — one `export` job per requested export (job id =
 * export id) and the daily scheduler `platform:lifecycle` at 01:40 UTC. Started by `server.ts` only; Jest calls the
 * services directly.
 */
export const LIFECYCLE_QUEUE = queueName('tenant-lifecycle');
export const LIFECYCLE_JOB = 'platform:lifecycle';
export const LIFECYCLE_PATTERN = '40 1 * * *';
export const EXPORT_JOB = 'export';

let queue: Queue | null = null;
let worker: Worker | null = null;

export const lifecycleQueue = (): Queue => {
  if (!queue) {
    queue = new Queue(LIFECYCLE_QUEUE, { connection: queueConnection(), defaultJobOptions: { removeOnComplete: true, removeOnFail: 100 } });
  }
  return queue;
};

/** Queues the build of one export (two attempts; the builder itself marks a final failure). */
export const enqueueExport = async (exportId: string): Promise<void> => {
  await lifecycleQueue().add(EXPORT_JOB, { exportId }, { jobId: exportId, attempts: 2, backoff: { type: 'exponential', delay: 30_000 } });
};

const run = async (job: Job) => {
  if (job.name === EXPORT_JOB) {
    const runner = exportRunner();
    if (!runner) throw new Error('lifecycle: no export runner registered');
    return runner((job.data as { exportId: string }).exportId);
  }
  return runLifecycle(new Date());
};

export const startLifecycleJobs = async (): Promise<Worker> => {
  await lifecycleQueue().upsertJobScheduler(LIFECYCLE_JOB, { pattern: LIFECYCLE_PATTERN }, { name: LIFECYCLE_JOB });
  if (!worker) {
    worker = instrumentWorker(new Worker(LIFECYCLE_QUEUE, withJobContext(run), { connection: queueConnection(), concurrency: 1 }), 'tenant-lifecycle');
    worker.on('failed', (job, err) => void reportError(err, { extra: { queue: 'tenant-lifecycle', jobId: job?.id } }));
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
