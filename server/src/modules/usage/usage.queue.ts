import { logger } from '../../config/logger';
import { createQueue, createWorker, queueName, type AppQueue, type AppWorker, type QueueJob } from '../../shared/queue';
import { instrumentWorker, withJobContext } from '../../shared/log/jobs';
import { reportError } from '../../shared/error-tracking';
import * as usageService from './usage.service';

/**
 * 027 (MVP v1.22 §25 P29): the daily usage job — a BullMQ job scheduler `platform:usage` at 01:10 UTC (one job however
 * many servers run), plus a catch-up at start-up. Started by `server.ts` only; Jest calls the service directly.
 */
export const USAGE_QUEUE = queueName('usage');
export const USAGE_JOB = 'platform:usage';
export const USAGE_PATTERN = '10 1 * * *';

/** What every job on this queue is created with - the queue and its worker both say it, because whichever starts first creates the queue. */
const QUEUE_DEFAULTS = { removeOnComplete: true, removeOnFail: 50 } as const;

let queue: AppQueue<Record<string, unknown>> | null = null;
let worker: AppWorker<Record<string, unknown>> | null = null;

export const usageQueue = (): AppQueue<Record<string, unknown>> => {
  if (!queue) {
    queue = createQueue<Record<string, unknown>>(USAGE_QUEUE, { ...QUEUE_DEFAULTS });
  }
  return queue;
};

const run = (_job: QueueJob<Record<string, unknown>>) => usageService.catchUp(new Date());

/** Registers the schedule, starts the worker and fills any missed days (server.ts). */
export const startUsageJobs = async (): Promise<AppWorker<Record<string, unknown>>> => {
  await usageQueue().upsertJobScheduler(USAGE_JOB, USAGE_PATTERN);
  if (!worker) {
    worker = instrumentWorker(createWorker<Record<string, unknown>>(USAGE_QUEUE, withJobContext(run), { concurrency: 1, queueDefaults: { ...QUEUE_DEFAULTS } }), 'usage');
    worker.on('failed', (job, err) => void reportError(err ?? new Error('job failed without an error'), { extra: { queue: 'usage', jobId: job?.id } }));
  }
  usageService.catchUp(new Date()).catch((err: unknown) => logger.error('Usage start-up catch-up failed', { error: (err as Error).message }));
  return worker;
};

export const closeUsage = async () => {
  const w = worker;
  const q = queue;
  worker = null;
  queue = null;
  await Promise.all([w?.close(), q?.close()]);
};
