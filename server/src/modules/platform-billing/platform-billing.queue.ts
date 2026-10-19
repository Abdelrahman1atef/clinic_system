import { Queue, Worker, type Job } from 'bullmq';
import { queueConnection, queueName } from '../../shared/queue';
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

let queue: Queue | null = null;
let worker: Worker | null = null;

export const subscriptionBillingQueue = (): Queue => {
  if (!queue) {
    queue = new Queue(SUBSCRIPTION_BILLING_QUEUE, { connection: queueConnection(), defaultJobOptions: { removeOnComplete: true, removeOnFail: 50 } });
  }
  return queue;
};

const run = (_job: Job) => runBillingTick(new Date());

/** Registers the schedule and starts the worker (server.ts). */
export const startSubscriptionBillingJobs = async (): Promise<Worker> => {
  await subscriptionBillingQueue().upsertJobScheduler(SUBSCRIPTION_BILLING_JOB, { pattern: SUBSCRIPTION_BILLING_PATTERN }, { name: SUBSCRIPTION_BILLING_JOB });
  if (!worker) {
    worker = instrumentWorker(new Worker(SUBSCRIPTION_BILLING_QUEUE, withJobContext(run), { connection: queueConnection(), concurrency: 1 }), 'subscription-billing');
    worker.on('failed', (job, err) => void reportError(err, { extra: { queue: 'subscription-billing', jobId: job?.id } }));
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
