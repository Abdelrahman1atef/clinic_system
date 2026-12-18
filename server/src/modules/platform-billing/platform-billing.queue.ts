import { createQueue, createWorker, queueName, type AppQueue, type AppWorker, type QueueJob } from '../../shared/queue';
import { instrumentWorker, withJobContext } from '../../shared/log/jobs';
import { reportError } from '../../shared/error-tracking';
import { runBillingTick } from './platform-billing.run';

/**
 * 032 (research R9): the hourly subscription billing run — a BullMQ job scheduler `billing:tick` at minute 5 (one job
 * however many servers run; the run also holds a Redis lock). Started by `server.ts` only; Jest calls the run directly.
 */
export const SUBSCRIPTION_BILLING_QUEUE = queueName('subscription-billing');
export const SUBSCRIPTION_BILLING_JOB = 'billing:tick';
export const SUBSCRIPTION_BILLING_PATTERN = '5 * * * *';

/** What every job on this queue is created with - the queue and its worker both say it, because whichever starts first creates the queue. */
const QUEUE_DEFAULTS = { removeOnComplete: true, removeOnFail: 50 } as const;

let queue: AppQueue<Record<string, unknown>> | null = null;
let worker: AppWorker<Record<string, unknown>> | null = null;

export const subscriptionBillingQueue = (): AppQueue<Record<string, unknown>> => {
  if (!queue) {
    queue = createQueue<Record<string, unknown>>(SUBSCRIPTION_BILLING_QUEUE, { ...QUEUE_DEFAULTS });
  }
  return queue;
};

const run = (_job: QueueJob<Record<string, unknown>>) => runBillingTick(new Date());

/** Registers the schedule and starts the worker (server.ts). */
export const startSubscriptionBillingJobs = async (): Promise<AppWorker<Record<string, unknown>>> => {
  await subscriptionBillingQueue().upsertJobScheduler(SUBSCRIPTION_BILLING_JOB, SUBSCRIPTION_BILLING_PATTERN);
  if (!worker) {
    worker = instrumentWorker(createWorker<Record<string, unknown>>(SUBSCRIPTION_BILLING_QUEUE, withJobContext(run), { concurrency: 1, queueDefaults: { ...QUEUE_DEFAULTS } }), 'subscription-billing');
    worker.on('failed', (job, err) => void reportError(err ?? new Error('job failed without an error'), { extra: { queue: 'subscription-billing', jobId: job?.id } }));
  }
  return worker;
};

export const closeSubscriptionBilling = async () => {
  const w = worker;
  const q = queue;
  worker = null;
  queue = null;
  await Promise.all([w?.close(), q?.close()]);
};
