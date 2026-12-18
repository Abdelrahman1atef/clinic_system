import { createQueue, createWorker, queueName, type AppQueue, type AppWorker, type QueueJob } from '../../shared/queue';
import { instrumentWorker, withJobContext } from '../../shared/log/jobs';
import { reportError } from '../../shared/error-tracking';
import * as trialService from './trial.service';

/**
 * 028 (US6, research R4): the daily trial job - a BullMQ job scheduler `platform:trials` at 01:20 UTC (one job however
 * many servers run). Started by `server.ts` only; Jest calls the service directly.
 */
export const TRIAL_QUEUE = queueName('trials');
export const TRIAL_JOB = 'platform:trials';
export const TRIAL_PATTERN = '20 1 * * *';

/** What every job on this queue is created with - the queue and its worker both say it, because whichever starts first creates the queue. */
const QUEUE_DEFAULTS = { removeOnComplete: true, removeOnFail: 50 } as const;

let queue: AppQueue<Record<string, unknown>> | null = null;
let worker: AppWorker<Record<string, unknown>> | null = null;

export const trialQueue = (): AppQueue<Record<string, unknown>> => {
  if (!queue) {
    queue = createQueue<Record<string, unknown>>(TRIAL_QUEUE, { ...QUEUE_DEFAULTS });
  }
  return queue;
};

const run = (_job: QueueJob<Record<string, unknown>>) => trialService.runDaily(new Date());

/** Registers the schedule and starts the worker (server.ts). */
export const startTrialJobs = async (): Promise<AppWorker<Record<string, unknown>>> => {
  await trialQueue().upsertJobScheduler(TRIAL_JOB, TRIAL_PATTERN);
  if (!worker) {
    worker = instrumentWorker(createWorker<Record<string, unknown>>(TRIAL_QUEUE, withJobContext(run), { concurrency: 1, queueDefaults: { ...QUEUE_DEFAULTS } }), 'trials');
    worker.on('failed', (job, err) => void reportError(err ?? new Error('job failed without an error'), { extra: { queue: 'trials', jobId: job?.id } }));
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
