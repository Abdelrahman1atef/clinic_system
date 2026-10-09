import { Queue, Worker, type Job } from 'bullmq';
import { logger } from '../../config/logger';
import { queueConnection, queueName } from '../../shared/queue';
import { runWithContext } from '../../shared/request-context';
import { reportError } from '../../shared/error-tracking';
import { runCleanup, runTick } from './communication.triggers';

/**
 * 023 research R4 (MVP v1.18 §13 rules 15 and 23): the communication center's scheduled jobs — `communication:tick` every
 * minute (the automatic messages, `runTick`) and `communication:cleanup` every day at 03:20 (`runCleanup`). BullMQ job
 * schedulers: one job per pattern however many servers run, and the worker takes one job at a time. Started by
 * `server.ts` only — importing the app (Jest) never opens these connections; tests call `runTick(now)` with a fixed clock.
 */
export const COMMUNICATION_QUEUE = queueName('communication');
export const TICK_JOB = 'communication:tick';
export const TICK_PATTERN = '* * * * *';
export const CLEANUP_JOB = 'communication:cleanup';
export const CLEANUP_PATTERN = '20 3 * * *';

let queue: Queue | null = null;
let worker: Worker | null = null;

/** Lazily created so importing the module never opens Redis connections by itself. */
export const communicationQueue = (): Queue => {
  if (!queue) {
    queue = new Queue(COMMUNICATION_QUEUE, { connection: queueConnection(), defaultJobOptions: { removeOnComplete: true, removeOnFail: 50 } });
    queue.on('error', (err) => logger.warn('Communication queue error', { error: err.message }));
  }
  return queue;
};

/** Registers both schedules (idempotent: a restart or a second server keeps one of each). */
export const scheduleCommunicationJobs = async (): Promise<void> => {
  const q = communicationQueue();
  await q.upsertJobScheduler(TICK_JOB, { pattern: TICK_PATTERN }, { name: TICK_JOB });
  await q.upsertJobScheduler(CLEANUP_JOB, { pattern: CLEANUP_PATTERN }, { name: CLEANUP_JOB });
};

const run = (job: Job) =>
  runWithContext({ requestId: job.id ?? 'communication-job' }, async () => {
    if (job.name === TICK_JOB) {
      const result = await runTick(new Date());
      if (result.queued + result.skipped + result.duplicates + result.notifications > 0) logger.info('Automatic messages created', { ...result });
    } else if (job.name === CLEANUP_JOB) {
      const result = await runCleanup();
      if (result.notifications > 0) logger.info('Communication cleanup done', { ...result });
    }
  });

/** Registers the schedules and starts the worker (server.ts). */
export const startCommunicationJobs = async (): Promise<Worker> => {
  await scheduleCommunicationJobs();
  if (!worker) {
    worker = new Worker(COMMUNICATION_QUEUE, run, { connection: queueConnection(), concurrency: 1 });
    worker.on('failed', (job, err) => {
      logger.error('Communication job failed', { jobId: job?.id, name: job?.name, error: err.message });
      void reportError(err, { extra: { queue: 'communication', jobId: job?.id, name: job?.name } });
    });
    worker.on('error', (err) => logger.warn('Communication worker error', { error: err.message }));
  }
  return worker;
};

/** Closes the worker and the queue (graceful shutdown and test teardown). */
export const closeCommunication = async () => {
  const w = worker;
  const q = queue;
  worker = null;
  queue = null;
  await Promise.all([w?.close(), q?.close()]);
};
