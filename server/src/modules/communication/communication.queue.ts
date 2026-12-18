import { createQueue, createWorker, queueName, type AppQueue, type AppWorker, type QueueJob } from '../../shared/queue';
import { instrumentWorker, withJobContext } from '../../shared/log/jobs';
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

/** What every job on this queue is created with - the queue and its worker both say it, because whichever starts first creates the queue. */
const QUEUE_DEFAULTS = { removeOnComplete: true, removeOnFail: 50 } as const;

let queue: AppQueue<Record<string, unknown>> | null = null;
let worker: AppWorker<Record<string, unknown>> | null = null;

/** Lazily created so importing the module never opens Redis connections by itself. */
export const communicationQueue = (): AppQueue<Record<string, unknown>> => {
  if (!queue) {
    queue = createQueue<Record<string, unknown>>(COMMUNICATION_QUEUE, { ...QUEUE_DEFAULTS });
  }
  return queue;
};

/** Registers both schedules (idempotent: a restart or a second server keeps one of each). */
export const scheduleCommunicationJobs = async (): Promise<void> => {
  const q = communicationQueue();
  await q.upsertJobScheduler(TICK_JOB, TICK_PATTERN);
  await q.upsertJobScheduler(CLEANUP_JOB, CLEANUP_PATTERN);
};

const run = async (job: QueueJob<Record<string, unknown>>): Promise<void> => {
  if (job.name === TICK_JOB) await runTick(new Date());
  else if (job.name === CLEANUP_JOB) await runCleanup();
};

/** Registers the schedules and starts the worker (server.ts). */
export const startCommunicationJobs = async (): Promise<AppWorker<Record<string, unknown>>> => {
  await scheduleCommunicationJobs();
  if (!worker) {
    worker = instrumentWorker(createWorker<Record<string, unknown>>(COMMUNICATION_QUEUE, withJobContext(run), { concurrency: 1, queueDefaults: { ...QUEUE_DEFAULTS } }), 'communication');
    worker.on('failed', (job, err) => void reportError(err ?? new Error('job failed without an error'), { extra: { queue: 'communication', jobId: job?.id, name: job?.name } }));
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
