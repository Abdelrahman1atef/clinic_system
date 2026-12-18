import { env } from '../../config/env';
import { createQueue, createWorker, queueName, type AppQueue, type AppWorker, type QueueJob } from '../../shared/queue';
import { instrumentWorker, withJobContext } from '../../shared/log/jobs';
import { reportError } from '../../shared/error-tracking';
import { logEvent } from '../../shared/log/events';
import { errorFields } from '../../shared/log/error-fields';
import { logger } from '../../config/logger';
import * as auditRepository from './audit.repository';
import type { AuditEntry } from './audit.service';

export const AUDIT_QUEUE = queueName('audit');

/**
 * AUDT-01: ten attempts with a 1 s exponential backoff (about 8.5 minutes in all) instead of three, and a job whose attempts are used up is KEPT
 * (14 days) in the failed set - not dropped after 100 newer failures - so `reconcileFailedAudit` can retry it once the database is back.
 */
export const AUDIT_JOB_OPTIONS = {
  removeOnComplete: true,
  removeOnFail: { age: 14 * 24 * 3600 },
  attempts: 10,
  backoff: { type: 'exponential', delay: 1000 },
} as const;
export const RECONCILE_EVERY_MS = 10 * 60 * 1000;
/** A job that still fails after this many reconcile rounds (a bad payload, a missing organisation) stays in the failed set for a person to look at instead of raising `audit.write_failed` every ten minutes for two weeks. */
export const MAX_RECONCILE_ROUNDS = 5;

let queue: AppQueue<AuditEntry> | null = null;
let worker: AppWorker<AuditEntry> | null = null;
let reconciler: NodeJS.Timeout | null = null;

/** Lazily created so importing the app never opens Redis connections by itself. */
export const auditQueue = (): AppQueue<AuditEntry> => {
  if (!queue) queue = createQueue<AuditEntry>(AUDIT_QUEUE, { ...AUDIT_JOB_OPTIONS, backoff: { ...AUDIT_JOB_OPTIONS.backoff } });
  return queue;
};

const persist = (job: QueueJob<AuditEntry>) => auditRepository.create(job.data);

/** Starts the in-process worker (spec §17: writes are queued so they never delay the response). */
export const startAuditWorker = (): AppWorker<AuditEntry> => {
  if (!worker) {
    worker = instrumentWorker(
      createWorker<AuditEntry>(AUDIT_QUEUE, withJobContext(persist), { concurrency: env.AUDIT_QUEUE_CONCURRENCY }),
      'audit'
    );
    worker.on('failed', (job, err) => {
      const error = err ?? new Error('audit job failed without an error');
      void reportError(error, { extra: { queue: 'audit', jobId: job?.id } });
      // The last attempt: the entry is not lost (it stays in the failed set), but an operator must know the audit trail is behind.
      if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
        logEvent('audit.write_failed', { entity_type: job.data.entity_type, entity_id: job.data.entity_id, action: job.data.action, attempts: job.attemptsMade, ...errorFields(error) });
      }
    });
    // Retry the kept jobs now (a restart after an outage) and then every ten minutes. unref: never holds the process open.
    void reconcileFailedAudit().catch(() => undefined);
    reconciler = setInterval(() => void reconcileFailedAudit().catch(() => undefined), RECONCILE_EVERY_MS);
    reconciler.unref();
  }
  return worker;
};

/** Puts the audit jobs that used up their attempts back in the queue with a fresh set of attempts; a job another server already moved is skipped. */
export const reconcileFailedAudit = async (limit = 1000): Promise<{ retried: number }> => {
  const queueHandle = auditQueue();
  const failed = await queueHandle.getFailed(0, limit - 1);
  let retried = 0;
  for (const job of failed) {
    // The round count lives in the job's own payload, not in the backend's attempt counter: pg-boss resets `retryCount` on requeue and BullMQ only does when
    // asked, so a guard written on that counter changes meaning with the backend. `reconcile_rounds` is the audit job's field - the queue does not own it, and a
    // producer that sets it is a bug. Five rounds, then a person looks at the job; the console's retry has no such cap, which is why the cap is here and not in the
    // queue.
    const rounds = ((job.data ?? {}) as { reconcile_rounds?: number }).reconcile_rounds ?? 0;
    if (rounds >= MAX_RECONCILE_ROUNDS) continue;
    try {
      // The requeue writes the payload: "back in the queue" and "rounds + 1" are one write, so a path that requeues without the worker cannot leave the count behind.
      await queueHandle.retryFailedFresh(job, (data) => ({ ...data, reconcile_rounds: rounds + 1 }));
      retried += 1;
    } catch {
      // not in the failed set any more - retried by another server
    }
  }
  if (retried) logger.warn('Audit entries retried after failed writes', { retried });
  return { retried };
};

/** Closes worker and queue connections (graceful shutdown and test teardown). */
export const closeAudit = async () => {
  const w = worker;
  const q = queue;
  worker = null;
  queue = null;
  if (reconciler) clearInterval(reconciler);
  reconciler = null;
  await Promise.all([w?.close(), q?.close()]);
};

/** Removes every job of this environment's queue (test isolation). */
export const drainAudit = async () => {
  const q = auditQueue();
  await q.waitUntilReady();
  await q.drain();
  await q.clearFailed();
};
