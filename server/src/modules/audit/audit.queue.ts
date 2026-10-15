import { Queue, Worker, type Job } from 'bullmq';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { queueConnection, queueName } from '../../shared/queue';
import { runWithContext } from '../../shared/request-context';
import { reportError } from '../../shared/error-tracking';
import * as auditRepository from './audit.repository';
import type { AuditEntry } from './audit.service';

export const AUDIT_QUEUE = queueName('audit');

let queue: Queue<AuditEntry> | null = null;
let worker: Worker<AuditEntry> | null = null;

/** Lazily created so importing the app never opens Redis connections by itself. */
export const auditQueue = (): Queue<AuditEntry> => {
  if (!queue) {
    queue = new Queue<AuditEntry>(AUDIT_QUEUE, {
      connection: queueConnection(),
      defaultJobOptions: { removeOnComplete: true, removeOnFail: 100, attempts: 3, backoff: { type: 'exponential', delay: 500 } },
    });
    queue.on('error', (err) => logger.warn('Audit queue error', { error: err.message }));
  }
  return queue;
};

const persist = (job: Job<AuditEntry>) =>
  runWithContext({ requestId: job.id ?? 'audit-job', organizationId: job.data.organization_id }, async () => {
      await auditRepository.create(job.data);
    });

/** Starts the in-process worker (spec §17: writes are queued so they never delay the response). */
export const startAuditWorker = (): Worker<AuditEntry> => {
  if (!worker) {
    worker = new Worker<AuditEntry>(AUDIT_QUEUE, persist, { connection: queueConnection(), concurrency: env.AUDIT_QUEUE_CONCURRENCY });
    worker.on('failed', (job, err) => {
      logger.error('Audit job failed', { jobId: job?.id, error: err.message });
      void reportError(err, { extra: { queue: 'audit', jobId: job?.id } });
    });
    worker.on('error', (err) => logger.warn('Audit worker error', { error: err.message }));
  }
  return worker;
};

/** Closes worker and queue connections (graceful shutdown and test teardown). */
export const closeAudit = async () => {
  const w = worker;
  const q = queue;
  worker = null;
  queue = null;
  await Promise.all([w?.close(), q?.close()]);
};

/** Removes every job of this environment's queue (test isolation). */
export const drainAudit = async () => {
  const q = auditQueue();
  await q.waitUntilReady();
  await q.drain(true);
  await q.clean(0, 1000, 'failed');
};
