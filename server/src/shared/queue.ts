import { env } from '../config/env';
import { bullQueue, bullWorker } from './queue.bullmq';
import { queueName } from './queue-connection';
import { pgQueue, pgWorker } from './queue.pg';
import type { AppQueue, AppWorker, JobOptions, JobProcessor, QueueCounts, WorkerOptions } from './queue-types';

export { queueConnection, queueName } from './queue-connection';
/** The two outcomes a processor can name: a permanent failure, and a job that waits for a send window (see `queue-errors.ts`). */
export { JobDeferred, UnrecoverableError } from './queue-errors';
export type { AppQueue, AppWorker, JobOptions, QueueCounts, QueueJob, QueueJobInput, WorkerOptions } from './queue-types';

/**
 * 079 (#269): where the queue lives. The hosted profile keeps BullMQ over Redis; a clinic install runs the queue in the database it already has, so it needs no
 * second service. The seam is this file and `queue-types.ts` - the twelve queues construct through `createQueue`/`createWorker` and never see a backend.
 */
export const queueDriver = (): 'redis' | 'postgres' => (env.QUEUE_DRIVER === 'postgres' ? 'postgres' : 'redis');

/** Every queue the application runs (the base name each module passes to `queueName`). D2 (audit C7-30): `trials` and `subscription-billing` were missing, so their failed jobs never showed in the console or the heartbeat. */
export const REGISTERED_QUEUES = ['accounting', 'audit', 'billing', 'campaigns', 'communication', 'messages', 'patient-imports', 'usage', 'tenant-lifecycle', 'trials', 'subscription-billing', 'einvoice'] as const;

export const createQueue = <T>(base: string, defaults: JobOptions = {}): AppQueue<T> =>
  queueDriver() === 'postgres' ? pgQueue<T>(base, defaults) : bullQueue<T>(base, defaults);

export const createWorker = <T>(base: string, processor: JobProcessor<T>, options: WorkerOptions = {}): AppWorker<T> =>
  queueDriver() === 'postgres' ? pgWorker<T>(base, processor, options) : bullWorker<T>(base, processor, options);

/** Job counts per registered queue, read through short-lived handles (the console's overview and health screens). */
export const queueCounts = async (): Promise<Record<string, QueueCounts>> => {
  const out: Record<string, QueueCounts> = {};
  for (const base of REGISTERED_QUEUES) {
    const queue = createQueue(base);
    try {
      out[base] = await queue.getJobCounts();
    } catch (error) {
      // Redis profile: an unreadable queue is the same outage as a dead Redis, and the console has always shown zeros for it. Postgres profile: the queue is the
      // database the application is already talking to, so a failure here is a real fault - it reaches the health screen rather than rendering as an empty queue.
      if (queueDriver() === 'postgres') {
        // 079 (#280): name the queue. The heartbeat reports this message, and "connection terminated" without saying which
        // queue's read failed is the same class of unhelpful as `queues: {}` was.
        throw new Error(`queue ${base}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
      out[base] = { waiting: 0, active: 0, delayed: 0, failed: 0 };
    } finally {
      await queue.close().catch(() => undefined);
    }
  }
  return out;
};

/**
 * Deletes the dead-letter rows beyond the newest `keep` of a queue (079 #269). BullMQ bounds failed jobs by count itself; pg-boss keeps them for a time, so the
 * count is restored here and run from the daily cleanup. A no-op on the hosted profile, where `removeOnFail` already bounds the set.
 */
export const trimDeadLetter = async (base: string, keep = 1000): Promise<number> => {
  if (!(REGISTERED_QUEUES as readonly string[]).includes(base)) return 0;
  if (queueDriver() !== 'postgres') return 0;
  const { trimDeadLetter: trim } = await import('./queue.pg');
  return trim(queueName(base), keep);
};

/** 027: the names of every queue the console may inspect or retry. */
export const registeredQueues = (): readonly string[] => REGISTERED_QUEUES;

/** Moves up to `limit` failed jobs of a registered queue back to waiting; returns how many were retried. */
export const retryFailedJobs = async (base: string, limit = 500): Promise<number> => {
  if (!(REGISTERED_QUEUES as readonly string[]).includes(base)) return -1;
  const queue = createQueue(base);
  try {
    const failed = await queue.getFailed(0, limit - 1);
    let retried = 0;
    for (const job of failed) {
      try {
        await queue.retryFailed(job);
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
