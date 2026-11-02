import { Queue, type ConnectionOptions } from 'bullmq';
import { redisSecurityOptions } from './redis-options';
import { env } from '../config/env';

/**
 * Background jobs run on Bull (BullMQ) over Redis (spec §2). Every queue gets its own connections
 * from these options; BullMQ requires maxRetriesPerRequest = null on worker connections.
 */
export const queueConnection = (): ConnectionOptions => ({
  host: env.REDIS_HOST,
  port: env.REDIS_PORT,
  password: env.REDIS_PASSWORD,
  ...redisSecurityOptions(),
  db: env.REDIS_DB,
  maxRetriesPerRequest: null,
  enableOfflineQueue: false,
});

/** Queue names are suffixed by environment so a test run never touches development jobs. */
export const queueName = (base: string) => `${base}-${env.NODE_ENV}`;

/** Every queue the application runs (the base name each module passes to `queueName`). D2 (audit C7-30): `trials` and `subscription-billing` were missing, so their failed jobs never showed in the console or the heartbeat. */
export const REGISTERED_QUEUES = ['audit', 'billing', 'campaigns', 'communication', 'messages', 'patient-imports', 'usage', 'tenant-lifecycle', 'trials', 'subscription-billing'] as const;

export interface QueueCounts {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
}

/** Job counts per registered queue, read through short-lived handles (the console's overview and health screens). */
export const queueCounts = async (): Promise<Record<string, QueueCounts>> => {
  const out: Record<string, QueueCounts> = {};
  for (const base of REGISTERED_QUEUES) {
    const queue = new Queue(queueName(base), { connection: queueConnection() });
    try {
      const counts = await queue.getJobCounts('waiting', 'active', 'delayed', 'failed');
      out[base] = { waiting: counts.waiting ?? 0, active: counts.active ?? 0, delayed: counts.delayed ?? 0, failed: counts.failed ?? 0 };
    } catch {
      out[base] = { waiting: 0, active: 0, delayed: 0, failed: 0 };
    } finally {
      await queue.close().catch(() => undefined);
    }
  }
  return out;
};

/** 027: the names of every queue the console may inspect or retry. */
export const registeredQueues = (): readonly string[] => REGISTERED_QUEUES;

/** Moves up to `limit` failed jobs of a registered queue back to waiting; returns how many were retried. */
export const retryFailedJobs = async (base: string, limit = 500): Promise<number> => {
  if (!(REGISTERED_QUEUES as readonly string[]).includes(base)) return -1;
  const queue = new Queue(queueName(base), { connection: queueConnection() });
  try {
    const jobs = await queue.getFailed(0, limit - 1);
    let retried = 0;
    for (const job of jobs) {
      try {
        await job.retry('failed');
        retried += 1;
      } catch {
        /* a job removed meanwhile */
      }
    }
    return retried;
  } finally {
    await queue.close().catch(() => undefined);
  }
};
