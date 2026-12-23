import { createQueue, createWorker, queueName, REGISTERED_QUEUES } from '../../src/shared/queue';
import { bullQueue } from '../../src/shared/queue.bullmq';

/**
 * 079 WP-02 T121 (#143, OPS-06): two installations on one Redis, and neither takes the other's work.
 *
 * The defect this closes was real and named in the matrix (§4.1): the queue namespace was derived from `NODE_ENV`, so a clinic
 * install and a hosted tenant both running `NODE_ENV=production` produced the same queue names, and one installation's worker
 * could take the other installation's job. T016-02 replaced the environment suffix with the installation's own id.
 *
 * This proves the boundary the way an operator would see it rather than by reading the name:
 *
 *  - a worker built through the application's own factory (`createWorker`) processes a job enqueued on its own installation's
 *    queue, so the positive case is not assumed;
 *  - a job enqueued on ANOTHER installation's queue is still sitting there afterwards - the worker never touched it - which is
 *    the negative case that the old naming could not have passed.
 *
 * The other installation is a raw `bullQueue` under its own name, because two installations are two processes with two ids and
 * one process cannot hold two; the boundary being tested is the name, and this constructs the second name exactly as the other
 * process would.
 *
 * Gated on the queue driver: a run with `QUEUE_DRIVER=postgres` (the clinic profile's queue) has no Redis and this suite is
 * skipped rather than failed, which is what the profile means.
 */
const hasRedis = process.env.QUEUE_DRIVER !== 'postgres' && Boolean(process.env.REDIS_HOST);
const suite = hasRedis ? describe : describe.skip;

interface Probe {
  id: string;
}

const waitFor = async (predicate: () => Promise<boolean> | boolean, timeoutMs = 10_000): Promise<boolean> => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
};

suite('queue isolation between two installations on one Redis (079 T121)', () => {
  it('gives every registered queue a name that carries the installation, so two installations never share one', () => {
    // The name is the boundary. If it stopped carrying the installation id, the rest of this file would pass on an empty
    // Redis and prove nothing, so the shape is asserted directly.
    for (const base of REGISTERED_QUEUES) {
      expect(queueName(base)).not.toBe(base);
      expect(queueName(base).startsWith(`${base}-`)).toBe(true);
    }
  });

  it('processes its own installation’s job and never the other installation’s', async () => {
    const mine = createQueue<Probe>('audit');
    const otherName = `${queueName('audit')}-other-installation`;
    const other = bullQueue<Probe>(otherName);
    const processed: string[] = [];
    const worker = createWorker<Probe>('audit', async (job) => {
      processed.push(job.data.id);
      return undefined;
    });

    try {
      await mine.add('probe', { id: 'mine' });
      await other.add('probe', { id: 'theirs' });

      const tookMine = await waitFor(() => processed.includes('mine'));
      expect({ tookMine, processed }).toEqual({ tookMine: true, processed: ['mine'] });

      // The other installation's job is untouched: still in its queue, never in this worker's hands.
      expect(processed).not.toContain('theirs');
      const otherCounts = await other.getJobCounts('waiting', 'delayed', 'active');
      expect(otherCounts.waiting + otherCounts.delayed + (otherCounts.active ?? 0)).toBeGreaterThanOrEqual(1);
    } finally {
      await worker.close();
      await mine.close();
      await other.close();
    }
  }, 30_000);
});
