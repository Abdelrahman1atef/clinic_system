import { createQueue, createWorker, queueName, type AppQueue, type AppWorker } from '../../shared/queue';
import { instrumentWorker, withJobContext } from '../../shared/log/jobs';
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

let queue: AppQueue<Record<string, unknown>> | null = null;
let worker: AppWorker<Record<string, unknown>> | null = null;

export const billingQueue = (): AppQueue<Record<string, unknown>> => {
  if (!queue) queue = createQueue<Record<string, unknown>>(BILLING_QUEUE, { removeOnComplete: true, removeOnFail: 20 });
  return queue;
};

/** Registers the schedule (idempotent) and starts the worker. */
export const startBillingJobs = async (): Promise<AppWorker<Record<string, unknown>>> => {
  await billingQueue().upsertJobScheduler(OVERDUE_JOB, OVERDUE_PATTERN);
  if (!worker) {
    worker = instrumentWorker(
      createWorker<Record<string, unknown>>(
        BILLING_QUEUE,
        withJobContext(async (job) => {
          if (job.name === OVERDUE_JOB) await markOverdueForJob();
        }),
        { concurrency: 1 }
      ),
      'billing'
    );
    worker.on('failed', (job, err) => void reportError(err ?? new Error('billing job failed without an error'), { extra: { queue: 'billing', jobId: job?.id } }));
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
