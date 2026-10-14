import { Queue, Worker } from 'bullmq';
import { logger } from '../../config/logger';
import { queueConnection, queueName } from '../../shared/queue';
import { runWithContext } from '../../shared/request-context';
import { reportError } from '../../shared/error-tracking';
import { markOverdueForJob } from './billing.service';

/**
 * 022 US9 (research R7): the first repeatable job of the system. Hourly, because organisations may sit in different time
 * zones; `markOverdue` compares each invoice's due date with its own organisation's local date. Started by `server.ts` only —
 * importing the app (Jest) never opens these connections.
 */
export const BILLING_QUEUE = queueName('billing');
export const OVERDUE_JOB = 'billing:overdue';
export const OVERDUE_PATTERN = '5 * * * *';

let queue: Queue | null = null;
let worker: Worker | null = null;

export const billingQueue = (): Queue => {
  if (!queue) {
    queue = new Queue(BILLING_QUEUE, { connection: queueConnection(), defaultJobOptions: { removeOnComplete: true, removeOnFail: 20 } });
    queue.on('error', (err) => logger.warn('Billing queue error', { error: err.message }));
  }
  return queue;
};

/** Registers the schedule (idempotent) and starts the worker. */
export const startBillingJobs = async (): Promise<Worker> => {
  await billingQueue().upsertJobScheduler(OVERDUE_JOB, { pattern: OVERDUE_PATTERN }, { name: OVERDUE_JOB });
  if (!worker) {
    worker = new Worker(
      BILLING_QUEUE,
      (job) =>
        runWithContext({ requestId: job.id ?? 'billing-job' }, async () => {
          if (job.name === OVERDUE_JOB) {
            const changed = await markOverdueForJob();
            if (changed > 0) logger.info('Invoices marked overdue', { changed });
          }
        }),
      { connection: queueConnection(), concurrency: 1 }
    );
    worker.on('failed', (job, err) => {
      logger.error('Billing job failed', { jobId: job?.id, error: err.message });
      void reportError(err, { extra: { queue: 'billing', jobId: job?.id } });
    });
    worker.on('error', (err) => logger.warn('Billing worker error', { error: err.message }));
  }
  return worker;
};

export const closeBilling = async () => {
  const w = worker;
  const q = queue;
  worker = null;
  queue = null;
  await Promise.all([w?.close(), q?.close()]);
};
