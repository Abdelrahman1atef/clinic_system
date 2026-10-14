import { Queue, Worker, type Job } from 'bullmq';
import { logger } from '../../config/logger';
import { queueConnection, queueName } from '../../shared/queue';
import { runWithContext } from '../../shared/request-context';
import { reportError } from '../../shared/error-tracking';
import * as usageService from './usage.service';

/**
 * 027 (MVP v1.22 §25 P29): the daily usage job — a BullMQ job scheduler `platform:usage` at 01:10 UTC (one job however
 * many servers run), plus a catch-up at start-up. Started by `server.ts` only; Jest calls the service directly.
 */
export const USAGE_QUEUE = queueName('usage');
export const USAGE_JOB = 'platform:usage';
export const USAGE_PATTERN = '10 1 * * *';

let queue: Queue | null = null;
let worker: Worker | null = null;

export const usageQueue = (): Queue => {
  if (!queue) {
    queue = new Queue(USAGE_QUEUE, { connection: queueConnection(), defaultJobOptions: { removeOnComplete: true, removeOnFail: 50 } });
    queue.on('error', (err) => logger.warn('Usage queue error', { error: err.message }));
  }
  return queue;
};

const run = (job: Job) =>
  runWithContext({ requestId: job.id ?? 'usage-job' }, async () => {
    const filled = await usageService.catchUp(new Date());
    if (filled > 0) logger.info('Daily usage computed', { rows: filled });
  });

/** Registers the schedule, starts the worker and fills any missed days (server.ts). */
export const startUsageJobs = async (): Promise<Worker> => {
  await usageQueue().upsertJobScheduler(USAGE_JOB, { pattern: USAGE_PATTERN }, { name: USAGE_JOB });
  if (!worker) {
    worker = new Worker(USAGE_QUEUE, run, { connection: queueConnection(), concurrency: 1 });
    worker.on('failed', (job, err) => {
      logger.error('Usage job failed', { jobId: job?.id, error: err.message });
      void reportError(err, { extra: { queue: 'usage', jobId: job?.id } });
    });
    worker.on('error', (err) => logger.warn('Usage worker error', { error: err.message }));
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
