import { randomUUID } from 'node:crypto';
import { installationId } from '../../src/config/env';
import { createQueue, createWorker, queueName } from '../../src/shared/queue';
import { bullQueue } from '../../src/shared/queue.bullmq';

/**
 * 079 WP-02 T121 (#143, OPS-06): two installations on one Redis, and neither takes the other's work.
 *
 * The defect this closes was real and named in the matrix (§4.1): the queue namespace was derived from `NODE_ENV`, so a clinic
 * install and a hosted tenant both running `NODE_ENV=production` produced the same queue names, and one installation's worker
 * could take the other installation's job. T016-02 replaced the environment suffix with the installation's own id.
 *
 * **Both handles are built from the name the product uses.** A module writes `export const AUDIT_QUEUE = queueName('audit')` and
 * passes that constant to `createQueue`/`createWorker`, which add no suffix of their own (`queue.ts:21-25`). A test that hands the
 * bare base to those factories listens on `audit`, a name no installation ever creates, and would prove something about a queue
 * that does not exist in production.
 *
 * The second installation is a literal name of the shape another installation has - `audit-<its own id>` - rather than this
 * installation's name plus a suffix. A worker never consumes a differently named queue whatever the naming scheme is; that part
 * is BullMQ's, so it is not what this case is for. What this case is for is that the two names are the ones the product builds.
 *
 * The suffix itself is asserted in `scheduler-inventory.test.ts`, which runs without a server: `queueName(base)` must equal
 * `base-<installationId>`, and that file also asserts the source of the name never mentions `NODE_ENV`. The second half is the
 * one that bites on the regression, because `installationId` resolves to the environment name wherever `INSTALLATION_ID` is
 * unset - test, dev and hosted - so the shape alone cannot tell the two implementations apart there.
 *
 * Gated on the queue driver, not on the environment: the clinic profile runs `QUEUE_DRIVER=postgres`, which has no Redis, and
 * that is the only reason this suite does not run. Everywhere else it runs, so a missing Redis is a failure rather than a skip.
 *
 * **Why this case's own queue carries a token, and why that is not a weakening.** Under test `installationId` IS `NODE_ENV`, so
 * every suite in a shard shares one namespace, and every suite that audits through `audit.service.ts` adds to `audit-test` on the
 * same Redis database. A worker this case starts on `audit-test` therefore takes those jobs too, and it should - they are the same
 * installation as far as the environment can tell. The first version of this case asserted that its worker took exactly one job,
 * and it went red on master in shard 1 with four audit ids from other suites in the list while the same file was green in shard 3:
 * it was asserting an isolation the test environment does not have. The case now names its own queue with a per-run token, so what
 * it observes is only what it added, and the exact-equality assertion means what it says. The boundary is unchanged: the worker
 * still listens on a name `queueName` built, and the other installation's job still sits on a differently named queue that no
 * worker here consumes.
 */
const suite = process.env.QUEUE_DRIVER === 'postgres' ? describe.skip : describe;

interface Probe {
  id: string;
}

/** Another installation's audit queue: the same base, that installation's own id. */
const OTHER_INSTALLATION_QUEUE = 'audit-7f3d9c1e-4a2b-4c5d-8e6f-9a0b1c2d3e4f';

const waitFor = async (predicate: () => Promise<boolean> | boolean, timeoutMs = 10_000): Promise<boolean> => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
};

suite('queue isolation between two installations on one Redis (079 T121)', () => {
  it('processes its own installation’s job and never the other installation’s', async () => {
    // The name the product uses, built the way a module builds it, with a per-run token in the base: the header says why the
    // ambient `audit-<NODE_ENV>` namespace cannot be used to observe this case's own job.
    const AUDIT_QUEUE = queueName(`audit-probe-${randomUUID()}`);
    const mine = createQueue<Probe>(AUDIT_QUEUE);
    const other = bullQueue<Probe>(OTHER_INSTALLATION_QUEUE);
    const processed: string[] = [];
    const worker = createWorker<Probe>(AUDIT_QUEUE, async (job) => {
      processed.push(job.data.id);
      return undefined;
    });

    try {
      await mine.add('probe', { id: 'mine' });
      await other.add('probe', { id: 'theirs' });

      const tookMine = await waitFor(() => processed.includes('mine'));
      expect({ tookMine, processed }).toEqual({ tookMine: true, processed: ['mine'] });

      // The other installation's job is untouched: still in its own queue, never in this worker's hands.
      expect(processed).not.toContain('theirs');
      const otherCounts = await other.getJobCounts('waiting', 'delayed', 'active');
      expect(otherCounts.waiting + otherCounts.delayed + (otherCounts.active ?? 0)).toBeGreaterThanOrEqual(1);
    } finally {
      await worker.close();
      await mine.close();
      await other.close();
    }
  }, 30_000);

  it('builds this installation’s name from the installation, which is what makes the case above a boundary', () => {
    // Kept here as well as in the inventory suite so the behavioural case cannot be read without it: if this fails, the case
    // above is comparing two arbitrary names and proves nothing.
    // Not `not.toBe(base-NODE_ENV)`: under test the installation id IS the environment name by design, so that assertion would
    // fail on correct code. The inventory suite checks the source instead - `queue-connection.ts` never reads NODE_ENV - which
    // is the form of this that holds everywhere.
    expect(queueName('audit')).toBe(`audit-${installationId}`);
  });
});
