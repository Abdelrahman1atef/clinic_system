import { createQueue, createWorker, queueName, type AppQueue, type AppWorker, type QueueJob } from '../../shared/queue';
import { instrumentWorker, withJobContext } from '../../shared/log/jobs';
import { reportError } from '../../shared/error-tracking';
import { runCampaignTick } from './campaign.runner';

/**
 * 024 research R9 (MVP v1.19 §14 rules 15–16): the campaign runner's schedule — `campaign:tick` every minute
 * (`runCampaignTick`). A BullMQ job scheduler: one job per minute however many servers run, and the worker takes one job
 * at a time; the messages themselves still go through 023's `messages` queue and worker. Started by `server.ts` only —
 * importing the app (Jest) never opens these connections; tests call `runCampaignTick(now)` with a fixed clock.
 */
export const CAMPAIGNS_QUEUE = queueName('campaigns');
export const CAMPAIGN_TICK_JOB = 'campaign:tick';
export const CAMPAIGN_TICK_PATTERN = '* * * * *';

/** What every job on this queue is created with - the queue and its worker both say it, because whichever starts first creates the queue. */
const QUEUE_DEFAULTS = { removeOnComplete: true, removeOnFail: 50 } as const;

let queue: AppQueue<Record<string, unknown>> | null = null;
let worker: AppWorker<Record<string, unknown>> | null = null;

/** Lazily created so importing the module never opens Redis connections by itself. */
export const campaignsQueue = (): AppQueue<Record<string, unknown>> => {
  if (!queue) {
    queue = createQueue<Record<string, unknown>>(CAMPAIGNS_QUEUE, { ...QUEUE_DEFAULTS });
  }
  return queue;
};

/** Registers the schedule (idempotent: a restart or a second server keeps one). */
export const scheduleCampaignJobs = async (): Promise<void> => {
  await campaignsQueue().upsertJobScheduler(CAMPAIGN_TICK_JOB, CAMPAIGN_TICK_PATTERN);
};

const run = async (job: QueueJob<Record<string, unknown>>): Promise<void> => {
  if (job.name !== CAMPAIGN_TICK_JOB) return;
  await runCampaignTick(new Date());
};

/** Registers the schedule and starts the worker (server.ts). */
export const startCampaignJobs = async (): Promise<AppWorker<Record<string, unknown>>> => {
  await scheduleCampaignJobs();
  if (!worker) {
    worker = instrumentWorker(createWorker<Record<string, unknown>>(CAMPAIGNS_QUEUE, withJobContext(run), { concurrency: 1, queueDefaults: { ...QUEUE_DEFAULTS } }), 'campaigns');
    worker.on('failed', (job, err) => void reportError(err ?? new Error('job failed without an error'), { extra: { queue: 'campaign', jobId: job?.id, name: job?.name } }));
  }
  return worker;
};

/** Closes the worker and the queue (graceful shutdown and test teardown); nothing to do when they were never opened. */
export const closeCampaigns = async () => {
  const w = worker;
  const q = queue;
  worker = null;
  queue = null;
  await Promise.all([w?.close(), q?.close()]);
};
