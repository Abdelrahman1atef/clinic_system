import { Queue, Worker } from 'bullmq';
import { drainNamespace } from '../../src/cli/queue-namespace-drain';
import { installationId } from '../../src/config/env';
import { queueConnection, queueName } from '../../src/shared/queue';

/**
 * 079 (WP-02 T016-02): queued work moves between namespaces, and the ways a move can lie are refused by name.
 *
 * These tests run the real drain against a real Redis with a probe queue of their own, because the property is what Redis holds afterwards: the
 * jobs that were in the old namespace are in the new one, still in the state they were in, and the old namespace is empty. Asserting on a plan, or
 * on the text of the module, would pass while a job was dropped.
 *
 * The failed job is produced by a real worker that throws rather than by `moveToFailed`, because a job that has not been worked on has no lock to
 * finish and BullMQ refuses the call - which is the difference between a failed job and a job pretending to be one.
 */
const PROBE = `drainprobe${Date.now()}`;
const FROM = `old${Date.now()}`;
const OLD = `${PROBE}-${FROM}`;
const NEW = queueName(PROBE);

const waitFor = async (check: () => Promise<boolean>, budgetMs = 10_000) => {
  for (let waited = 0; waited < budgetMs; waited += 50) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('condition not reached in time');
};

describe('queue namespace drain (WP-02 T016-02)', () => {
  let old: Queue;
  let fresh: Queue;

  beforeEach(async () => {
    old = new Queue(OLD, { connection: queueConnection() });
    fresh = new Queue(NEW, { connection: queueConnection() });
    await old.obliterate({ force: true }).catch(() => undefined);
    await fresh.obliterate({ force: true }).catch(() => undefined);
  });

  afterEach(async () => {
    await old.obliterate({ force: true }).catch(() => undefined);
    await fresh.obliterate({ force: true }).catch(() => undefined);
    await old.close().catch(() => undefined);
    await fresh.close().catch(() => undefined);
  });

  it('moves waiting, delayed and failed work into this installation, and leaves the old namespace empty', async () => {
    // A real failure first, through a worker that throws, so the job carries an attempt and a reason.
    const worker = new Worker(OLD, async () => {
      throw new Error('provider refused');
    }, { connection: queueConnection() });
    await old.add('send', { patient: 'c' });
    await waitFor(async () => (await old.getFailedCount()) === 1);
    await worker.close();
    // Then the two states a queue holds without anybody working on it.
    // A job of the kind `message.queue.ts` enqueues: a custom id, so enqueueing twice is a no-op, with its own attempt policy.
    const waiting = await old.add('send', { patient: 'a' }, { jobId: 'msg-abc-123', attempts: 3, backoff: { type: 'fixed', delay: 1_000 } });
    const delayed = await old.add('send', { patient: 'b' }, { delay: 60_000 });

    // The dry run is the default and it changes nothing: the counts are reported, the jobs stay where they are.
    const dry = await drainNamespace({ from: FROM, apply: false, bases: [PROBE] });
    expect(dry.queues).toHaveLength(1);
    expect(dry.queues[0]).toMatchObject({ waiting: 1, delayed: 1, failed: 1, leftFailed: 1, moved: 0 });
    expect(dry.total).toBe(2);
    // `Queue.count()` counts waiting, delayed and paused - not failed - so the states are read explicitly rather than summed by the wrong helper.
    expect(await old.getJobCounts('waiting', 'delayed', 'failed')).toMatchObject({ waiting: 1, delayed: 1, failed: 1 });

    // A failed job is not moved by default: it is counted, named in the report, and left where it is, because moving it means re-queueing it as
    // fresh work and losing the reason it failed. That is the operator's call, not a side effect of a rename.
    const applied = await drainNamespace({ from: FROM, apply: true, bases: [PROBE] });
    expect(applied.queues[0]).toMatchObject({ moved: 2, leftFailed: 1 });
    expect(await old.getJobCounts('waiting', 'delayed', 'failed')).toMatchObject({ waiting: 0, delayed: 0, failed: 1 });
    expect(await fresh.getJobCounts('waiting', 'delayed')).toMatchObject({ waiting: 1, delayed: 1 });

    // And with `--failed`, the same job crosses as waiting work that will be attempted again under the new name.
    const withFailed = await drainNamespace({ from: FROM, apply: true, bases: [PROBE], includeFailed: true });
    expect(withFailed.queues[0]).toMatchObject({ moved: 1, leftFailed: 0 });
    expect(await old.getJobCounts('waiting', 'delayed', 'failed')).toMatchObject({ waiting: 0, delayed: 0, failed: 0 });
    expect(await fresh.getWaitingCount()).toBe(2);
    // What the move carries, asserted rather than described: the payload, the custom id (so a re-run cannot duplicate a message send) and the
    // attempt policy. What it does not: the attempts already made, which are state on the job rather than an option.
    const movedJobs = await fresh.getJobs(['waiting']);
    const carried = movedJobs.find((job) => (job.data as { patient?: string }).patient === 'a');
    expect(carried?.id).toBe('msg-abc-123');
    expect(waiting.id).toBe('msg-abc-123');
    expect(carried?.opts.attempts).toBe(3);
    expect(carried?.opts.backoff).toEqual({ type: 'fixed', delay: 1_000 });
    expect(carried?.attemptsMade).toBe(0);
    // An auto-generated id is a number, and BullMQ refuses a numeric string as a custom id - so that job arrives under a fresh one.
    const movedDelayed = await fresh.getJobs(['delayed']);
    expect(movedDelayed).toHaveLength(1);
    expect(movedDelayed[0].id).not.toBe(delayed.id);
    expect(movedDelayed[0].data).toEqual({ patient: 'b' });
  }, 30_000);

  it('refuses a namespace with work in flight, because a job moved while it runs runs twice or not at all', async () => {
    let release = () => undefined as void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const worker = new Worker(OLD, async () => held, { connection: queueConnection(), concurrency: 1 });
    await old.add('send', { patient: 'd' });
    try {
      await waitFor(async () => (await old.getActiveCount()) === 1);
      await expect(drainNamespace({ from: FROM, apply: true, bases: [PROBE] })).rejects.toThrow(/in flight/);
    } finally {
      release();
      await worker.close().catch(() => undefined);
    }
  }, 30_000);

  it('fails loudly on a queue it cannot read, and says which one', async () => {
    // A queue name BullMQ refuses is the honest version of "cannot read": the point is that a run which could not look must never print the same
    // thing as a run that looked and found nothing.
    await expect(drainNamespace({ from: FROM, apply: true, bases: ['probe:with:colons'] })).rejects.toThrow(/could not be read/);
    await expect(drainNamespace({ from: FROM, apply: true, bases: ['probe:with:colons'] })).rejects.toThrow(/probe:with:colons/);
  }, 20_000);

  it('refuses to drain this installation onto itself', async () => {
    await expect(drainNamespace({ from: installationId, apply: true, bases: [PROBE] })).rejects.toThrow(/nothing to move/);
  });
});
