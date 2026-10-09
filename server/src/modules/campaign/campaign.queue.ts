import { Queue, Worker, type Job } from 'bullmq';
import { logger } from '../../config/logger';
import { queueConnection, queueName } from '../../shared/queue';
import { runWithContext } from '../../shared/request-context';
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

let queue: Queue | null = null;
let worker: Worker | null = null;

/** Lazily created so importing the module never opens Redis connections by itself. */
export const campaignsQueue = (): Queue => {
  if (!queue) {
    queue = new Queue(CAMPAIGNS_QUEUE, { connection: queueConnection(), defaultJobOptions: { removeOnComplete: true, removeOnFail: 50 } });
    queue.on('error', (err) => logger.warn('Campaigns queue error', { error: err.message }));
  }
  return queue;
};

/** Registers the schedule (idempotent: a restart or a second server keeps one). */
export const scheduleCampaignJobs = async (): Promise<void> => {
  await campaignsQueue().upsertJobScheduler(CAMPAIGN_TICK_JOB, { pattern: CAMPAIGN_TICK_PATTERN }, { name: CAMPAIGN_TICK_JOB });
};

const run = (job: Job) =>
  runWithContext({ requestId: job.id ?? 'campaign-job' }, async () => {
    if (job.name !== CAMPAIGN_TICK_JOB) return;
    const result = await runCampaignTick(new Date());
    if (result.started + result.cancelled + result.released + result.excluded + result.completed > 0) logger.info('Campaign tick', { ...result });
  });

/** Registers the schedule and starts the worker (server.ts). */
export const startCampaignJobs = async (): Promise<Worker> => {
  await scheduleCampaignJobs();
  if (!worker) {
    worker = new Worker(CAMPAIGNS_QUEUE, run, { connection: queueConnection(), concurrency: 1 });
    worker.on('failed', (job, err) => {
      logger.error('Campaign job failed', { jobId: job?.id, name: job?.name, error: err.message });
      void reportError(err, { extra: { queue: 'campaign', jobId: job?.id, name: job?.name } });
    });
    worker.on('error', (err) => logger.warn('Campaign worker error', { error: err.message }));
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
