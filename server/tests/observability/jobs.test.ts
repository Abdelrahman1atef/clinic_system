import { Queue, QueueEvents, Worker, type Job } from 'bullmq';
import { queueConnection } from '../../src/shared/queue';
import { instrumentWorker, withJobContext, withOrigin } from '../../src/shared/log/jobs';
import { runWithContext } from '../../src/shared/request-context';
import { captureLogs, LogCapture } from '../setup/log-capture';
import type { AppWorker } from '../../src/shared/queue-types';

const QUEUE_NAME = `obs-jobs-test-${Date.now()}`;

/**
 * 029 US3 (R6, FR-009): one instrumentation covers start, success, failure/retry and connection trouble.
 *
 * #71: two of these timed out at 15000 ms on one shard of run 49723080580 while the same commit passed on three others. The
 * cause is a race this file built for itself: each test created its `QueueEvents` *after* `queue.add`, so on a busy runner the
 * in-process worker could finish the job before the subscription existed, the completion event was missed, and
 * `waitUntilFinished` never resolved - a load-dependent timeout with no assertion behind it. One `QueueEvents` is now opened
 * in `beforeAll` and awaited before any job is added, which is what makes the wait deterministic rather than merely longer.
 *
 * Two real defects went with it: every `new QueueEvents(...)` opened its own Redis connection and none was closed, so a run
 * leaked one per test, and the first test left a `queue.once('waiting')` listener that never resolved. Neither explains a
 * failure on one shard of four - the leak is a fixed cost of three, identical on every runner for the same commit - so they
 * are fixed as defects, not as the cause.
 *
 * The budget is 30000 ms as well, and that is a trade worth naming: these tests assert log contents, not durations, so
 * nothing else here would catch a 15-to-30-second regression.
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
    // A real BullMQ worker on purpose: this suite is about what `instrumentWorker` does with one, and the seam's `AppWorker` is the shape it accepts. The cast is
    // the boundary between the two, in a test that deliberately sits on the hosted driver's side of it.
    const raw = new Worker(QUEUE_NAME, withJobContext(processor as never) as unknown as (job: Job) => Promise<unknown>, { connection: queueConnection(), concurrency: 1 });
    // `instrumentWorker` takes the seam's worker; this suite deliberately runs a real BullMQ one, so the cast is the boundary between the two.
    const instrumented = instrumentWorker(raw as unknown as AppWorker<unknown>, 'obs-jobs');
    try {
      await raw.waitUntilReady();
      await run(raw);
    } finally {
      await instrumented.close();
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
