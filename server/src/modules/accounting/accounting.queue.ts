import { Queue, Worker } from 'bullmq';
import { logger } from '../../config/logger';
import { reportError } from '../../shared/error-tracking';
import { instrumentWorker, withJobContext } from '../../shared/log/jobs';
import { queueConnection, queueName } from '../../shared/queue';
import { processAccountingBatch } from './accounting.processor';

export const ACCOUNTING_QUEUE = queueName('accounting');
export const ACCOUNTING_RECOVERY_JOB = 'accounting:recover-source-events';
export const ACCOUNTING_RECOVERY_PATTERN = '* * * * *';

let queue: Queue | null = null;
let worker: Worker | null = null;

export const accountingQueue = () => {
  if (!queue) queue = new Queue(ACCOUNTING_QUEUE, { connection: queueConnection(), defaultJobOptions: { removeOnComplete: true, removeOnFail: 100 } });
  return queue;
};

/** Durable DB events are the source of truth; the persistent BullMQ schedule wakes the scanner after restarts. */
export async function startAccountingJobs() {
  await accountingQueue().upsertJobScheduler(ACCOUNTING_RECOVERY_JOB, { pattern: ACCOUNTING_RECOVERY_PATTERN }, { name: ACCOUNTING_RECOVERY_JOB });
  if (!worker) {
    worker = instrumentWorker(new Worker(ACCOUNTING_QUEUE, withJobContext(async (job) => {
      if (job.name === ACCOUNTING_RECOVERY_JOB) await processAccountingBatch();
    }), { connection: queueConnection(), concurrency: 2 }), 'accounting');
    worker.on('failed', (job, error) => {
      logger.error('Accounting recovery job failed', { jobId: job?.id, errorCode: 'accounting_recovery_scan_failed' });
      void reportError(error instanceof Error ? error : new Error('Accounting recovery job failed'), { extra: { queue: 'accounting', jobId: job?.id } });
    });
  }
  // Catch up immediately on boot; the minute scheduler remains the durable wakeup if the process exits here.
  try { await processAccountingBatch(); }
  catch (error) {
    logger.error('Accounting recovery startup scan failed', { errorCode: 'accounting_recovery_scan_failed' });
    void reportError(error instanceof Error ? error : new Error('Accounting recovery startup scan failed'), { extra: { queue: 'accounting', phase: 'startup_scan' } });
  }
  return worker;
}

export async function closeAccounting() {
  const currentWorker = worker;
  const currentQueue = queue;
  worker = null;
  queue = null;
  await Promise.all([currentWorker?.close(), currentQueue?.close()]);
}
