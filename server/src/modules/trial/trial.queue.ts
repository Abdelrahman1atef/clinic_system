import { Queue, Worker, type Job } from 'bullmq';
import { logger } from '../../config/logger';
import { queueConnection, queueName } from '../../shared/queue';
import { runWithContext } from '../../shared/request-context';
import { reportError } from '../../shared/error-tracking';
import * as trialService from './trial.service';

/**
 * 028 (US6, research R4): the daily trial job - a BullMQ job scheduler `platform:trials` at 01:20 UTC (one job however
 * many servers run). Started by `server.ts` only; Jest calls the service directly.
 */
export const TRIAL_QUEUE = queueName('trials');
export const TRIAL_JOB = 'platform:trials';
export const TRIAL_PATTERN = '20 1 * * *';

let queue: Queue | null = null;
let worker: Worker | null = null;

export const trialQueue = (): Queue => {
  if (!queue) {
    queue = new Queue(TRIAL_QUEUE, { connection: queueConnection(), defaultJobOptions: { removeOnComplete: true, removeOnFail: 50 } });
    queue.on('error', (err) => logger.warn('Trial queue error', { error: err.message }));
  }
  return queue;
};

const run = (job: Job) =>
  runWithContext({ requestId: job.id ?? 'trials-job' }, async () => {
    const result = await trialService.runDaily(new Date());
    if (result.noticed + result.past_due + result.suspended > 0) logger.info('Daily trial run', result);
  });

/** Registers the schedule and starts the worker (server.ts). */
export const startTrialJobs = async (): Promise<Worker> => {
  await trialQueue().upsertJobScheduler(TRIAL_JOB, { pattern: TRIAL_PATTERN }, { name: TRIAL_JOB });
  if (!worker) {
    worker = new Worker(TRIAL_QUEUE, run, { connection: queueConnection(), concurrency: 1 });
    worker.on('failed', (job, err) => {
      logger.error('Trial job failed', { jobId: job?.id, error: err.message });
      void reportError(err, { extra: { queue: 'trials', jobId: job?.id } });
    });
    worker.on('error', (err) => logger.warn('Trial worker error', { error: err.message }));
  }
  return worker;
};

export const closeTrials = async () => {
  const w = worker;
  const q = queue;
  worker = null;
  queue = null;
  await Promise.all([w?.close(), q?.close()]);
};
