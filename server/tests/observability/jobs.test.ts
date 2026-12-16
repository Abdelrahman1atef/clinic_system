import { Queue, QueueEvents, Worker, type Job } from 'bullmq';
import { queueConnection } from '../../src/shared/queue';
import { instrumentWorker, withJobContext, withOrigin } from '../../src/shared/log/jobs';
import { runWithContext } from '../../src/shared/request-context';
import { captureLogs, LogCapture } from '../setup/log-capture';

const QUEUE_NAME = `obs-jobs-test-${Date.now()}`;

/**
 * 029 US3 (R6, FR-009): one instrumentation covers start, success, failure/retry and connection trouble.
 *
 * #71: these tests wait on Redis, and a loaded runner can take longer than the budget to answer. Two of them timed out at
 * 15000 ms while the same commit passed on three other shards, so the budget is 30000 here and the waits are made cheaper
 * rather than longer: one `QueueEvents` subscription is opened for the file instead of one per test (each of the old ones
 * was never closed, so a run leaked a Redis connection per test), and the first test no longer leaves a listener that
 * never resolves. A genuine stall still fails, just later.
 */
describe('job instrumentation (FR-009, R6)', () => {
  let queue: Queue;
  let events: QueueEvents;
  let capture: LogCapture;

  beforeAll(async () => {
    queue = new Queue(QUEUE_NAME, { connection: queueConnection() });
    events = new QueueEvents(QUEUE_NAME, { connection: queueConnection() });
    await events.waitUntilReady();
  });
  afterAll(async () => {
    await queue.obliterate({ force: true }).catch(() => undefined);
    await events.close();
    await queue.close();
  });
  beforeEach(() => {
    capture = captureLogs();
  });
  afterEach(() => capture.restore());

  const withWorker = async (processor: (job: Job) => Promise<unknown>, run: (worker: Worker) => Promise<void>) => {
    const worker = instrumentWorker(new Worker(QUEUE_NAME, withJobContext(processor), { connection: queueConnection(), concurrency: 1 }), 'obs-jobs');
    try {
      await worker.waitUntilReady();
      await run(worker);
    } finally {
      await worker.close();
    }
  };

  it('logs job.started and job.succeeded with queue, name, attempt and duration', async () => {
    await withWorker(
      async () => 'ok',
      async () => {
        const job = await queue.add('write', { organization_id: 'org-1' });
        await job.waitUntilFinished(events);
      }
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    const started = capture.events('job.started');
    const succeeded = capture.events('job.succeeded');
    expect(started[0]).toMatchObject({ level: 'debug', queue: 'obs-jobs', job_name: 'write', attempt: 1 });
    expect(succeeded[0]).toMatchObject({ level: 'info', queue: 'obs-jobs', job_name: 'write', attempt: 1, organization_id: 'org-1' });
    expect(typeof succeeded[0].ms).toBe('number');
  }, 30000);

  it('shares one reference across a job run’s lines and carries the origin_reference', async () => {
    let seenRefs: string[] = [];
    await withWorker(
      async () => {
        const { currentContext } = require('../../src/shared/request-context');
        seenRefs.push(currentContext()?.requestId);
        return 'ok';
      },
      async () => {
        const data = runWithContext({ requestId: 'ORIGINREQ' }, () => withOrigin({}));
        const job = await queue.add('traced', data);
        await job.waitUntilFinished(events);
      }
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    const started = capture.events('job.started');
    const succeeded = capture.events('job.succeeded');
    expect(started.find((l) => l.job_name === 'traced')?.reference).toBe(succeeded.find((l) => l.job_name === 'traced')?.reference);
    expect(succeeded.find((l) => l.job_name === 'traced')?.origin_reference).toBe('ORIGINREQ');
    expect(seenRefs[0]).not.toBe('ORIGINREQ');
  }, 30000);

  it('logs job.failed as a warning with will_retry while attempts remain, then error on the last one', async () => {
    await withWorker(
      async () => {
        throw new Error('temporary trouble');
      },
      async () => {
        const job = await queue.add('flaky', {}, { attempts: 2, backoff: { type: 'fixed', delay: 10 } });
        await job.waitUntilFinished(events).catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    );
    const failed = capture.events('job.failed').filter((l) => l.job_name === 'flaky');
    expect(failed.length).toBeGreaterThanOrEqual(2);
    expect(failed[0]).toMatchObject({ level: 'warn', will_retry: true, error_class: 'Error', error_message: 'temporary trouble' });
    expect(failed[failed.length - 1]).toMatchObject({ level: 'error', will_retry: false });
  }, 30000);
});
