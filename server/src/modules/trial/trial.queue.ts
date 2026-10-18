import { Queue, Worker, type Job } from 'bullmq';
import { queueConnection, queueName } from '../../shared/queue';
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

let queue: Queue | null = null;
let worker: Worker | null = null;

export const trialQueue = (): Queue => {
  if (!queue) {
    queue = new Queue(TRIAL_QUEUE, { connection: queueConnection(), defaultJobOptions: { removeOnComplete: true, removeOnFail: 50 } });
  }
  return queue;
};

const run = (_job: Job) => trialService.runDaily(new Date());

/** Registers the schedule and starts the worker (server.ts). */
export const startTrialJobs = async (): Promise<Worker> => {
  await trialQueue().upsertJobScheduler(TRIAL_JOB, { pattern: TRIAL_PATTERN }, { name: TRIAL_JOB });
  if (!worker) {
    worker = instrumentWorker(new Worker(TRIAL_QUEUE, withJobContext(run), { connection: queueConnection(), concurrency: 1 }), 'trials');
    worker.on('failed', (job, err) => void reportError(err, { extra: { queue: 'trials', jobId: job?.id } }));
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
