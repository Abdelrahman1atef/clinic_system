import { Queue, Worker, type Job } from 'bullmq';
import { queueConnection, queueName } from '../../shared/queue';
import { instrumentWorker, withJobContext } from '../../shared/log/jobs';
import { reportError } from '../../shared/error-tracking';
import { runReportTick } from './clinic-einvoice.report';

/**
 * 063 (spec FR-017): the e-invoice reporting run - a BullMQ job scheduler `einvoice:tick` every 5 minutes (one job however many servers run; the run also
 * holds a Redis lock). Started by `server.ts` only; Jest calls the run directly.
 */
export const EINVOICE_QUEUE = queueName('einvoice');
export const EINVOICE_JOB = 'einvoice:tick';
export const EINVOICE_PATTERN = '*/5 * * * *';

let queue: Queue | null = null;
let worker: Worker | null = null;

export const einvoiceQueue = (): Queue => {
  if (!queue) queue = new Queue(EINVOICE_QUEUE, { connection: queueConnection(), defaultJobOptions: { removeOnComplete: true, removeOnFail: 50 } });
  return queue;
};

const run = (_job: Job) => runReportTick(new Date());

/** Registers the schedule and starts the worker (server.ts). */
export const startEInvoiceJobs = async (): Promise<Worker> => {
  await einvoiceQueue().upsertJobScheduler(EINVOICE_JOB, { pattern: EINVOICE_PATTERN }, { name: EINVOICE_JOB });
  if (!worker) {
    worker = instrumentWorker(new Worker(EINVOICE_QUEUE, withJobContext(run), { connection: queueConnection(), concurrency: 1 }), 'einvoice');
    worker.on('failed', (job, err) => void reportError(err, { extra: { queue: 'einvoice', jobId: job?.id } }));
  }
  return worker;
};

export const closeEInvoice = async () => {
  const w = worker;
  const q = queue;
  worker = null;
  queue = null;
  await Promise.all([w?.close(), q?.close()]);
};
