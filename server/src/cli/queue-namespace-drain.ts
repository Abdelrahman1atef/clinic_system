/**
 * 079 (WP-02 T016-02): move queued work from one queue namespace to another.
 *
 * Every queue name carries the installation's identity (`queueName`), and it used to carry the environment instead. Two things make a move necessary
 * rather than cosmetic: a restore brings the database and not the `.env`, so a replacement host can come up with a different id while the queued work
 * of the old installation sits under the old name; and an installation that adopts an explicit id for the first time has jobs under the name it used
 * before. Either way the work is not lost - it is in Redis - but nothing will ever pick it up until it is moved.
 *
 * Dry run by default, like every other destructive tool here. `--apply` moves the work that has not finished - waiting and delayed jobs - to the current
 * namespace. Failed jobs are counted and left where they are unless `--failed` is given, and that is deliberate: BullMQ only produces a failed job by
 * working one, so moving one means re-queueing it as fresh work and losing the reason it failed. That is the operator's decision, not a side effect of
 * a rename.
 *
 * The move is at-least-once: each job is added to the new namespace and then removed from the old one, so a crash between the two duplicates a job
 * rather than losing one. Every queue handler in this application is retry-safe for that reason (rule 4), and a duplicate is the failure this tool
 * chooses on purpose.
 *
 * Two refusals that matter more than the move itself:
 *
 *  - a queue it cannot read stops the run by name, because "no jobs to move" and "I could not look" must never print the same thing;
 *  - a namespace with jobs in flight is refused, because a job that is being worked on while it is moved is a job that runs twice or not at all.
 *    Stop the API and the workers first - the run sheet says so.
 *
 *   node dist/cli/queue-namespace-drain.js --from <namespace> [--apply] [--failed] [--json]
 */
import { Queue } from 'bullmq';
import { REGISTERED_QUEUES, queueConnection, queueName } from '../shared/queue';
import { installationId } from '../config/env';

export type QueueMove = {
  /** The base name, e.g. `accounting`. */
  base: string;
  /** The queue it was read from, e.g. `accounting-production`. */
  from: string;
  /** The queue it belongs in now. */
  to: string;
  waiting: number;
  delayed: number;
  failed: number;
  /** Jobs in flight in the old namespace; non-zero refuses the run. */
  active: number;
  /** Failed jobs left in the old namespace because `--failed` was not given. */
  leftFailed: number;
  moved: number;
};

export type DrainReport = {
  from: string;
  to: string;
  apply: boolean;
  queues: QueueMove[];
  /** Jobs that would move (dry run) or did (`--apply`). */
  total: number;
};

const MOVED_STATES = ['waiting', 'delayed', 'failed'] as const;

/**
 * The drain itself, as a function so the CLI is a thin wrapper and the test drives the real thing against a real Redis. Throws - rather than
 * returning a quiet zero - when a queue cannot be read or when the old namespace has work in flight; the caller decides what to print.
 */
export const drainNamespace = async (opts: {
  from: string;
  apply: boolean;
  bases?: readonly string[];
  /** Where the work is going. Defaults to this installation's namespace. */
  to?: string;
  /** Re-queue failed jobs as fresh work under the new name, losing the reason they failed. Off unless asked for. */
  includeFailed?: boolean;
}): Promise<DrainReport> => {
  const to = opts.to ?? installationId;
  if (!opts.from) throw new Error('--from is required: the namespace the work is in now');
  if (opts.from === to) throw new Error(`--from ${opts.from} is this installation's own namespace; there is nothing to move`);

  const bases = opts.bases ?? REGISTERED_QUEUES;
  const queues: QueueMove[] = [];

  for (const base of bases) {
    const from = `${base}-${opts.from}`;
    const target = queueName(base);
    let old: Queue | undefined;
    let fresh: Queue | undefined;
    let counts: Record<string, number>;
    try {
      old = new Queue(from, { connection: queueConnection() });
      fresh = new Queue(target, { connection: queueConnection() });
      counts = await old.getJobCounts('waiting', 'delayed', 'failed', 'active');
    } catch (error) {
      await old?.close().catch(() => undefined);
      await fresh?.close().catch(() => undefined);
      throw new Error(`queue ${from} could not be read (${error instanceof Error ? error.message : String(error)}); queues after it were not touched`);
    }

    const active = counts.active ?? 0;
    const move: QueueMove = {
      base,
      from,
      to: target,
      waiting: counts.waiting ?? 0,
      delayed: counts.delayed ?? 0,
      failed: counts.failed ?? 0,
      active,
      leftFailed: opts.includeFailed ? 0 : counts.failed ?? 0,
      moved: 0,
    };
    try {
      if (active > 0) {
        throw new Error(`${from} has ${active} job(s) in flight; stop the API and the workers before draining, or the same job runs twice`);
      }
      if (opts.apply) {
        for (const state of MOVED_STATES) {
          // A failed job is left where it is unless the operator asked for it, and even then it is re-queued as fresh work - see the header.
          if (state === 'failed' && !opts.includeFailed) continue;
          const jobs = await old.getJobs([state], 0, -1);
          for (const job of jobs) {
            // What carries: the payload, and every option that decides how the job runs - `attempts`, `backoff`, `priority`, `removeOn*` - because
            // they are the policy the queue was given. What does not: `attemptsMade`, which is state on the job rather than an option, so a moved job
            // starts its attempt budget again.
            //
            // The id is the one judgement call. A custom id is the job's identity in its own queue - `message.queue.ts` sets it to the message id so
            // that enqueueing twice is a no-op - and it carries, so a re-run of this drain cannot duplicate that work. An auto-generated id is a
            // number, and BullMQ refuses a numeric string as a custom id, so those get a fresh one and the move is at-least-once for them: add first,
            // remove second, so a crash duplicates rather than loses - which is why every handler here is retry-safe (rule 4).
            const { jobId, ...opts } = job.opts;
            const keepsId = jobId !== undefined && !/^\d+$/.test(String(jobId));
            await fresh.add(job.name, job.data, keepsId ? { ...opts, jobId } : opts);
            await job.remove();
            move.moved += 1;
          }
        }
      }
    } catch (error) {
      throw new Error(`${error instanceof Error ? error.message : String(error)} (stopped at ${from} after moving ${move.moved} job(s))`);
    } finally {
      await old.close().catch(() => undefined);
      await fresh.close().catch(() => undefined);
    }
    queues.push(move);
  }

  const total = queues.reduce((sum, q) => sum + (opts.apply ? q.moved : q.waiting + q.delayed + (opts.includeFailed ? q.failed : 0)), 0);
  return { from: opts.from, to, apply: opts.apply, queues, total };
};

const main = async () => {
  const args = process.argv.slice(2);
  const fromIdx = args.indexOf('--from');
  const from = fromIdx >= 0 ? args[fromIdx + 1] : '';
  const apply = args.includes('--apply');
  const includeFailed = args.includes('--failed');
  const report = await drainNamespace({ from, apply, includeFailed });
  if (args.includes('--json')) {
    console.log(JSON.stringify(report));
    return;
  }
  for (const q of report.queues) {
    console.log(
      `${q.from} -> ${q.to}: ${q.waiting} waiting, ${q.delayed} delayed, ${q.failed} failed` +
        `${q.leftFailed ? ` (${q.leftFailed} failed left behind - --failed re-queues them, losing the reason)` : ''}${apply ? `, ${q.moved} moved` : ''}`,
    );
  }
  console.log(
    `queue-namespace-drain: ${report.total} job(s) ${apply ? 'moved' : 'would move'} from ${report.from} to ${report.to}` +
      (apply ? '' : ' - dry run, nothing moved (--apply to move)'),
  );
};

if (require.main === module) {
  main()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(String(err));
      process.exit(1);
    });
}
