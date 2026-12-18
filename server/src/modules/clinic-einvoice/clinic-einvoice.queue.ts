import { createQueue, createWorker, queueName, type AppQueue, type AppWorker, type QueueJob } from '../../shared/queue';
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

/** What every job on this queue is created with - the queue and its worker both say it, because whichever starts first creates the queue. */
const QUEUE_DEFAULTS = { removeOnComplete: true, removeOnFail: 50 } as const;

let queue: AppQueue<Record<string, unknown>> | null = null;
let worker: AppWorker<Record<string, unknown>> | null = null;

export const einvoiceQueue = (): AppQueue<Record<string, unknown>> => {
  if (!queue) queue = createQueue<Record<string, unknown>>(EINVOICE_QUEUE, { ...QUEUE_DEFAULTS });
  return queue;
};

const run = (_job: QueueJob<Record<string, unknown>>) => runReportTick(new Date());

/** Registers the schedule and starts the worker (server.ts). */
export const startEInvoiceJobs = async (): Promise<AppWorker<Record<string, unknown>>> => {
  await einvoiceQueue().upsertJobScheduler(EINVOICE_JOB, EINVOICE_PATTERN);
  if (!worker) {
    worker = instrumentWorker(createWorker<Record<string, unknown>>(EINVOICE_QUEUE, withJobContext(run), { concurrency: 1, queueDefaults: { ...QUEUE_DEFAULTS } }), 'einvoice');
    worker.on('failed', (job, err) => void reportError(err ?? new Error('job failed without an error'), { extra: { queue: 'einvoice', jobId: job?.id } }));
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
