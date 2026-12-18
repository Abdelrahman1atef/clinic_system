import type { AppWorker, QueueJob } from '../queue-types';
import { logEvent } from './events';
import { errorFields } from './error-fields';
import { currentContext, newReference, runWithContext, type RequestContext } from '../request-context';

/**
 * 029 (R6, FR-009): adds the originating request's reference to job data at the moment it is queued, so the job's
 * own run (which gets a fresh reference, R6) can still be tied back to the request that started it. Every
 * `queue.add(...)` call made during a request wraps its data with this; `origin_reference` is what the line carries.
 */
export const withOrigin = <T extends Record<string, unknown>>(data: T): T & { origin_reference?: string } => {
  const reference = currentContext()?.requestId;
  return reference ? { ...data, origin_reference: reference } : data;
};

/**
 * Per-job logging context, shared between `instrumentWorker` (which creates it as soon as BullMQ reports the job
 * `active`, always before the processor runs) and `withJobContext` (which runs the processor inside it, and falls
 * back to making its own when a test calls it without `instrumentWorker`). Cleared once the job settles.
 */
const jobContexts = new WeakMap<QueueJob<unknown>, RequestContext>();

const contextFor = (job: QueueJob<unknown>): RequestContext => {
  const existing = jobContexts.get(job);
  if (existing) return existing;
  const data = job.data as { origin_reference?: string; organization_id?: string } | undefined;
  const created: RequestContext = { requestId: newReference(), originReference: data?.origin_reference, organizationId: data?.organization_id };
  jobContexts.set(job, created);
  return created;
};

/**
 * 029 (R6): wraps a job processor so its run gets its own reference (shared with `instrumentWorker`'s lines for the
 * same job) while keeping the queuing request's reference as `origin_reference` and the organisation from the job
 * data, when present.
 */
export const withJobContext = <J extends QueueJob<unknown>, R>(processor: (job: J) => Promise<R>): ((job: J) => Promise<R>) => {
  return (job: J) => runWithContext(contextFor(job), () => processor(job));
};

const startTimes = new WeakMap<QueueJob<unknown>, bigint>();

const elapsed = (job: QueueJob<unknown>): number => {
  const startedAt = startTimes.get(job);
  startTimes.delete(job);
  return startedAt ? Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6) : 0;
};

/**
 * 029 (R6, FR-009): one instrumentation for every BullMQ worker — `job.started` (debug) on `active`,
 * `job.succeeded` (info, with duration) on `completed`, `job.failed` on `failed` (warn with `will_retry: true`
 * while attempts remain, error on the last one) and `queue.unavailable` on a connection `error`. Each job's lines
 * share one reference with `withJobContext`'s run of its processor. Replaces each queue's own duplicate
 * `worker.on('failed', …)` warning.
 */
export const instrumentWorker = <T>(worker: AppWorker<T>, queue: string): AppWorker<T> => {
  worker.on('active', (job) => {
    if (!job) return;
    startTimes.set(job, process.hrtime.bigint());
    const attempt = job.attemptsMade + 1;
    runWithContext(contextFor(job), () => logEvent('job.started', { queue, job_name: job.name, job_id: job.id, attempt }));
  });

  worker.on('completed', (job) => {
    if (!job) return;
    const ms = elapsed(job);
    const context = contextFor(job);
    runWithContext(context, () => logEvent('job.succeeded', { queue, job_name: job.name, job_id: job.id, attempt: job.attemptsMade, ms }));
    jobContexts.delete(job);
  });

  worker.on('failed', (job, err) => {
    const error = err ?? new Error('job failed without an error');
    if (!job) {
      logEvent('job.failed', { queue, job_name: 'unknown', job_id: '', attempt: 0, ms: 0, will_retry: false, ...errorFields(error) });
      return;
    }
    const ms = elapsed(job);
    const maxAttempts = job.opts?.attempts ?? 1;
    const willRetry = job.attemptsMade < maxAttempts;
    const context = contextFor(job);
    runWithContext(context, () =>
      logEvent(
        'job.failed',
        { queue, job_name: job.name, job_id: job.id, attempt: job.attemptsMade, ms, will_retry: willRetry, ...errorFields(error) },
        willRetry ? 'warn' : 'error'
      )
    );
    if (!willRetry) jobContexts.delete(job);
  });

  worker.on('error', (_job, err) => {
    const error = err ?? new Error('queue error');
    logEvent('queue.unavailable', { queue, ...errorFields(error) });
  });

  return worker;
};
