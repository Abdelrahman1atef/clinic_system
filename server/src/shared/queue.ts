import { Queue, type ConnectionOptions } from 'bullmq';
import { env } from '../config/env';

/**
 * Background jobs run on Bull (BullMQ) over Redis (spec §2). Every queue gets its own connections
 * from these options; BullMQ requires maxRetriesPerRequest = null on worker connections.
 */
export const queueConnection = (): ConnectionOptions => ({
  host: env.REDIS_HOST,
  port: env.REDIS_PORT,
  password: env.REDIS_PASSWORD,
  db: env.REDIS_DB,
  maxRetriesPerRequest: null,
  enableOfflineQueue: false,
});

/** Queue names are suffixed by environment so a test run never touches development jobs. */
export const queueName = (base: string) => `${base}-${env.NODE_ENV}`;

/** Every queue the application runs (the base name each module passes to `queueName`). */
export const REGISTERED_QUEUES = ['audit', 'billing', 'campaigns', 'communication', 'messages', 'patient-imports', 'usage'] as const;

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
