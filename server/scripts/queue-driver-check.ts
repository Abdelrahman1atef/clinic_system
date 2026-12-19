/**
 * 079 (#269): the database queue driver, checked against a real database.
 *
 * **Why this is a script and not a Jest test.** `pg-boss` is ESM-only, and Jest's CJS runtime cannot load it: `await import('pg-boss')` inside `client()` throws
 * `createRequireEsmError` under Jest while the same import works under plain Node 22 (`require(esm)` is supported there since 22.12, but Jest's module registry
 * is not Node's). The seam keeps the import dynamic so the hosted profile never loads the package at all - so this file runs under `tsx`, outside Jest, and the
 * rest of the suite stays free of the dependency. CI needs a step for it; until that step exists, this is a check a person runs, not a gate.
 *
 * Every wait polls for the condition with a deadline (rule 36): pg-boss's worker polls every ~2 seconds, so a fixed sleep would be asserting on luck.
 *
 *   cd server && DATABASE_URL=... npx tsx scripts/queue-driver-check.ts
 */
import { randomUUID } from 'crypto';
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Client } from 'pg';
import { env } from '../src/config/env';
import { pgQueue, pgWorker } from '../src/shared/queue.pg';
import { JobDeferred, UnrecoverableError } from '../src/shared/queue-errors';
import type { AppQueue, AppWorker, JobOptions } from '../src/shared/queue-types';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A row from `pgboss.queue`, read on the connection the driver uses - the queue's own role, which is the only role granted that schema. */
const queueQueueRow = async (name: string): Promise<{ retention_seconds: number; deletion_seconds: number } | undefined> => {
  if (!env.DATABASE_QUEUE_URL) throw new Error('DATABASE_QUEUE_URL is not set: the retention check reads pgboss.queue as the queue\'s own role.');
  const client = new Client({ connectionString: env.DATABASE_QUEUE_URL });
  await client.connect();
  try {
    const { rows } = await client.query<{ retention_seconds: number; deletion_seconds: number }>(
      'SELECT retention_seconds, deletion_seconds FROM pgboss.queue WHERE name = $1',
      [name],
    );
    return rows[0];
  } finally {
    await client.end();
  }
};
const failures: string[] = [];
let checks = 0;

// Every check belongs to a section, and every section declares how many it should produce. A section that stops running - an early return, a block deleted, a
// loop that never enters - otherwise leaves the run green with fewer checks and a `N/N` that has no expected N to be measured against.
//
// **The sizes live here, not at the call sites.** Declaring them inside their blocks meant a deleted block deleted its own expectation with it, and the reviewer
// removed every section body to get `0/0 checks passed`, exit 0. With the table outside, a block that stops running leaves its entry at `0 of N checks ran`.
const SECTIONS: Record<string, number> = {
  'counts and completion': 2,
  'the options a job reports back': 1,
  attempts: 2,
  'failed set and requeue': 4,
  deferral: 4,
  'permanent failure': 1,
  // Two when the disappearance wait runs, one when the job skips it: the column check always runs, so a flat 1 would leave the wait itself unpinned.
  retention: process.env.QUEUE_CHECK_RETENTION === '1' ? 2 : 1,
  'provider limit across three processes': 4,
};

const perSection = new Map<string, number>();
let currentSection = 'start';
const section = (name: string) => {
  if (!(name in SECTIONS)) throw new Error(`section "${name}" is not declared in SECTIONS`);
  console.log(name);
  currentSection = name;
  perSection.set(name, perSection.get(name) ?? 0);
};

const check = (what: string, ok: boolean, detail?: unknown) => {
  checks += 1;
  perSection.set(currentSection, (perSection.get(currentSection) ?? 0) + 1);
  if (ok) {
    console.log(`  ok  ${what}`);
    return;
  }
  failures.push(what);
  console.log(`  FAIL ${what}${detail === undefined ? '' : ` - ${JSON.stringify(detail)}`}`);
};

/** Polls until `probe` returns something truthy, or fails the check with what it last saw. Never a fixed sleep. */
const until = async <T>(what: string, probe: () => Promise<T | undefined | null | false>, timeoutMs = 20_000): Promise<T | undefined> => {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  for (;;) {
    const value = await probe();
    if (value) return value;
    last = value;
    if (Date.now() > deadline) {
      check(what, false, { timedOut: true, last });
      return undefined;
    }
    await sleep(100);
  }
};

const opened: { queue: AppQueue<Record<string, unknown>>; worker?: AppWorker<Record<string, unknown>> }[] = [];

// `defaults` is `JobOptions`, not the literal `{ attempts: 2 }` TypeScript infers from a default: the retention case passes `removeOnFail`, and an inferred
// literal type rejected it - a type error nothing caught, because `scripts/` is in neither `tsconfig.json` nor `tsconfig.test.json`.
const openQueue = <T extends Record<string, unknown>>(base: string, defaults: JobOptions = { attempts: 2 }): AppQueue<T> => {
  const queue = pgQueue<T>(base, defaults);
  opened.push({ queue: queue as unknown as AppQueue<Record<string, unknown>> });
  return queue;
};

const startWorker = <T extends Record<string, unknown>>(
  base: string,
  processor: (job: { data: T; attemptsMade: number; opts: { attempts?: number } }) => Promise<unknown>,
  defaults: JobOptions = { attempts: 2 },
) => {
  const worker = pgWorker<T>(base, processor as never, { concurrency: 1, queueDefaults: defaults });
  opened.push({ queue: pgQueue<T>(base, defaults) as unknown as AppQueue<Record<string, unknown>>, worker: worker as unknown as AppWorker<Record<string, unknown>> });
};

const cleanup = async () => {
  for (const entry of opened.splice(0)) {
    await entry.worker?.close().catch(() => undefined);
    await entry.queue.drain().catch(() => undefined);
    await entry.queue.clearFailed().catch(() => undefined);
  }
};

const run = async () => {
  const unique = () => `check-${randomUUID().slice(0, 8)}`;

  // 1. the counts a console reads, and the run itself
  {
    const base = unique();
    section('counts and completion');
    const queue = openQueue<{ n: number }>(base);
    const ran: number[] = [];
    // Counted before the worker exists, so the assertion is about the queue rather than about how fast a worker drains it.
    await queue.add('j', { n: 1 });
    await queue.add('j', { n: 2 });
    check('two queued jobs read as two waiting', (await queue.getJobCounts('waiting')).waiting === 2);
    startWorker<{ n: number }>(base, async (job) => {
      ran.push(job.data.n);
    });
    await until('both jobs run', async () => ran.length === 2);
    check('both ran', ran.sort().join() === '1,2', ran);
    await until('the queue empties', async () => (await queue.getJobCounts('waiting', 'active')).waiting === 0);
    await cleanup();
  }

  // 1b. the options a job was queued with, read back from the row rather than remembered by the caller
  {
    const base = unique();
    section('the options a job reports back');
    const queue = openQueue<{ n: number }>(base, { attempts: 3 });
    const id = await queue.add('j', { n: 1 }, { jobId: `key-${base}`, attempts: 4, backoff: { type: 'exponential', delay: 60_000 } });
    const job = await queue.getJob(id as string);
    check(
      'the idempotency key, the attempt limit and the backoff come back, not only the count',
      JSON.stringify(job?.opts) === JSON.stringify({ jobId: `key-${base}`, attempts: 4, backoff: { type: 'exponential', delay: 60_000 }, priority: 0 }),
      job?.opts,
    );
    await cleanup();
  }

  // 2. the attempts a job gets and the attempt number it sees
  {
    const base = unique();
    section('attempts');
    const queue = openQueue<{ n: number }>(base, { attempts: 3 });
    const seen: { attemptsMade: number; attempts?: number }[] = [];
    startWorker<{ n: number }>(base, async (job) => {
      seen.push({ attemptsMade: job.attemptsMade, attempts: job.opts.attempts });
      if (job.attemptsMade < 3) throw new Error('not yet');
    }, { attempts: 3 });
    await queue.add('j', { n: 1 }, { attempts: 3 });
    await until('three attempts', async () => seen.length === 3);
    check(
      'three attempts, numbered 1/2/3, each knowing its own limit',
      JSON.stringify(seen) === JSON.stringify([{ attemptsMade: 1, attempts: 3 }, { attemptsMade: 2, attempts: 3 }, { attemptsMade: 3, attempts: 3 }]),
      seen,
    );
    check('a job that succeeded on its last attempt is not in the failed set', (await queue.getFailedCount()) === 0);
    await cleanup();
  }

  // 3. a job that used up its attempts, and the requeue that carries a new payload
  {
    const base = unique();
    section('failed set and requeue');
    const queue = openQueue<{ n: number; rounds?: number }>(base, { attempts: 1 });
    startWorker<{ n: number; rounds?: number }>(base, async () => {
      throw new Error('always');
    }, { attempts: 1 });
    const id = await queue.add('j', { n: 1 }, { attempts: 1 });
    const failed = await until('the job in the failed set', async () => {
      const rows = await queue.getFailed(0, 10);
      return rows.length > 0 ? rows : undefined;
    });
    check('the failed job carries its payload', JSON.stringify(failed?.[0]?.data) === JSON.stringify({ n: 1 }), failed?.[0]?.data);
    check('its state reads failed', (await queue.getJobState(id as string)) === 'failed');
    check('the failed count is one', (await queue.getFailedCount()) === 1);
    if (failed?.[0]) {
      await queue.retryFailedFresh(failed[0], (data) => ({ ...data, rounds: (data.rounds ?? 0) + 1 }));
      const again = await until('the requeued job to fail again', async () => {
        const rows = await queue.getFailed(0, 10);
        return rows.length > 0 ? rows : undefined;
      });
      check('the round count travelled in the payload the requeue wrote', JSON.stringify(again?.[0]?.data) === JSON.stringify({ n: 1, rounds: 1 }), again?.[0]?.data);
    }
    await cleanup();
  }

  // 4. a deferred job waits for its window without using an attempt
  {
    const base = unique();
    section('deferral');
    const queue = openQueue<{ n: number }>(base, { attempts: 1 });
    const ran: number[] = [];
    let first = true;
    startWorker<{ n: number }>(base, async (job) => {
      ran.push(job.data.n);
      if (first) {
        first = false;
        throw new JobDeferred(new Date(Date.now() + 1500));
      }
    }, { attempts: 1 });
    const id = await queue.add('j', { n: 1 }, { attempts: 1 });
    await until('the job to be deferred once', async () => ran.length === 1);
    // Polled, not sampled once: `ran` records the attempt before the processor throws, so the first read can land while the job is still `active` and before the
    // deferral's follow-up row exists - which is how this check failed once on a local run with `{"waiting":0,"active":1,"delayed":0}` (rule 36).
    const counts = await until('the job to be parked as delayed', async () => {
      const seen = await queue.getJobCounts('delayed', 'failed');
      return seen.delayed > 0 ? seen : undefined;
    });
    check('the parked job reads as delayed', (counts?.delayed ?? 0) > 0, counts);
    check('the park is not a failure', counts?.failed === 0, counts);
    check('its state is not failed', (await queue.getJobState(id as string)) !== 'failed');
    await until('the deferred job to run when its window opens', async () => ran.length === 2);
    check('it ran twice, once before its window and once after', ran.join() === '1,1', ran);
    await cleanup();
  }

  // 5. a permanent failure is not retried
  {
    const base = unique();
    section('permanent failure');
    const queue = openQueue<{ n: number }>(base, { attempts: 3 });
    let attempts = 0;
    startWorker<{ n: number }>(base, async () => {
      attempts += 1;
      throw new UnrecoverableError('permanent');
    }, { attempts: 3 });
    await queue.add('j', { n: 1 }, { attempts: 3 });
    await until('the job in the failed set', async () => (await queue.getFailedCount()) > 0);
    await sleep(2500);
    check('it was attempted once, not three times', attempts === 1, attempts);
    await cleanup();
  }

  // 6. retention: the setting reaches the queue, and - when asked - the row actually goes
  {
    const base = unique();
    section('retention');
    const queue = openQueue<{ n: number }>(base, { attempts: 1, removeOnFail: { age: 60_000 } });
    startWorker<{ n: number }>(base, async () => {
      throw new Error('retention');
    }, { attempts: 1, removeOnFail: { age: 60_000 } });
    await queue.add('j', { n: 1 }, { attempts: 1 });
    await until('the job to be dead-lettered', async () => (await queue.getFailedCount()) === 1);

    // The setting has to reach the queue, not just the driver: pg-boss reads `deleteAfterSeconds` off the dead-letter queue's own row, and its maintenance pass
    // (60 s here) is what acts on it. Reading the row is the check that the number arrived; `QUEUE_CHECK_RETENTION=1` also waits for the row to go.
    // `retention_seconds`, not `deletion_seconds`: a dead-letter copy is a queued row with `completed_on` NULL, so its `keep_until` comes from the queue's
    // retention and `deleteAfterSeconds` never touches it. Asserting the column that does not govern it is how the first version of this check passed while
    // nothing was ever deleted.
    // **Read as the queue's own role, not through the bypass client.** #279 part 2 moved the driver onto `app_queue` and the installer creates the schema's
    // objects as the owner, so `clinic_bypass` holds nothing on `pgboss.queue` any more - the first CI run of that change failed here with `42501
    // permission denied for table queue`. That is the honest read anyway: the question is what the queue's connection can see of its own settings.
    const row = await queueQueueRow(`${base}.dead`);
    check('the dead-letter queue carries the retention the job asked for', Number(row?.retention_seconds) === 60, row);

    if (process.env.QUEUE_CHECK_RETENTION === '1') {
      // Deliberately longer than the maintenance interval plus the window: the row can only go on a pass that runs after both.
      await until('the dead-letter row to disappear after its window', async () => (await queue.getFailedCount()) === 0, 240_000);
      check('the dead-letter row was deleted by the maintenance pass', (await queue.getFailedCount()) === 0);
    } else {
      console.log('  ..  the disappearance wait is skipped here (set QUEUE_CHECK_RETENTION=1; the CI job runs it)');
    }
    await cleanup();
  }

  // 7. the provider limit is one window shared by three processes that do not start together
  //
  // The property the shared window exists for: several processes, one window, twenty calls a second between them. It needs two things the rest of this file does
  // not: `LIMITER_STORE=postgres` and `DATABASE_SESSION_STORE_URL` - the limiter is the request path's, and it connects as the store role (#271). Children with
  // 30 in flight each are what makes it a real test: with fewer, a broken gate still lands under twenty per second and the check passes for the wrong reason,
  // which is exactly what the first version of this did (mutation: sleep-then-proceed gave `worst: 40` once the concurrency was raised).
  //
  // 079 (#280): three children, each starting at its own random offset. Two children spawned together prove the shared window only for a simultaneous start; a
  // staggered one - the shape a clinic has, where a second worker starts minutes later - slipped past it. A per-process bucket now has to pass a window whose
  // members do not line up, and the pid count has to be three.
  {
    const base = unique();
    section('provider limit across three processes');
    const queue = openQueue<{ n: number }>(base, { attempts: 1 });
    // One file per child. Two processes appending to one file is a merge, not a count: a line interleaved with another loses two stamps to the parser, which is
    // how this section failed on 2026-12-18 with one pid claiming while the total fell short. With a file each, a child that writes nothing is a child problem
    // and the markers say which stage it stopped at, and the count line measures the children rather than the writer.
    const logFiles = [0, 1, 2].map((index) => path.join(os.tmpdir(), `provider-limit-${base}-${index}.log`));
    for (const file of logFiles) fs.writeFileSync(file, '');

    const JOBS = 60;
    const PER_SECOND = 20;

    // **Separate processes, not workers in one.** A shared in-process bucket passes a multi-client test in one process and fails the requirement, so the count has
    // to come from real connections against one queue - and from starts that do not coincide.
    // The local binary rather than `npx`: a child that cannot start must fail loudly, and `npx` resolving from the child's cwd is one more thing to depend on.
    const tsx = path.join(__dirname, '..', 'node_modules', '.bin', 'tsx');
    // Distinct by construction, not by luck: `Math.random()` alone collides about 0.6% of the time over three children, and the
    // check below requires three distinct offsets - a guard that fails at random gets disabled by whoever hits it next. Each
    // child still starts at a different moment (60 ms of jitter inside its own 120 ms band), which is the property.
    const startOffsets = logFiles.map((_, index) => index * 120 + Math.floor(Math.random() * 60));
    const children = logFiles.map((file, index) =>
      spawn(tsx, [path.join(__dirname, 'queue-provider-limit-child.ts')], {
        env: { ...process.env, QUEUE_NAME: base, LOG_FILE: file, START_DELAY_MS: String(startOffsets[index]) },
        stdio: ['ignore', 'ignore', 'inherit'],
      }),
    );
    // A child that dies is the answer, not a slow run: without this the wait below spends its whole deadline polling for a file nobody is writing, and says only
    // `timedOut`. The exit is recorded, and the poll fails the moment one of them is gone.
    const exits: (number | null)[] = logFiles.map(() => null);
    children.forEach((child, index) => child.on('exit', (code) => { exits[index] = code; }));
    const allLines = () => logFiles.flatMap((file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean));
    const stampsSeen = () => allLines().filter((line) => /^\d+ \d+$/.test(line)).length;
    try {
      // The jobs are enqueued only once all three children report a ready worker. Enqueuing first and letting a child start
      // afterwards is how the first version of this change failed on 2026-12-19 (run on 873cf90a): two children drained all
      // sixty jobs before the third had a worker up, so "all three contributed" was really "the two earliest were enough".
      await until('all three children to report a ready worker', async () => {
        const gone = exits.map((code, index) => (code === null ? undefined : `child ${index} exited ${code}`)).filter(Boolean);
        if (gone.length > 0) throw new Error(gone.join('; '));
        return allLines().filter((line) => line.startsWith('ready ')).length === 3;
      }, 60_000);
      for (let i = 0; i < JOBS; i += 1) await queue.add('j', { n: i }, { attempts: 1 });
      await until('every job to be attempted', async () => {
        const gone = exits.map((code, index) => (code === null ? undefined : `child ${index} exited ${code}`)).filter(Boolean);
        if (gone.length > 0) throw new Error(gone.join('; '));
        return stampsSeen() >= JOBS;
      }, 180_000);
    } finally {
      for (const child of children) child.kill('SIGTERM');
    }

    const raw = allLines();
    // Only `<pid> <stamp>` lines are provider calls; the children also write `start`/`ready`/`claimed` markers, which is how a zero-stamp run says where it stopped.
    const lines = raw.map((line) => line.split(' ')).filter((parts) => parts.length === 2 && parts.every((part) => Number.isFinite(Number(part)))).map(([pid, stamp]) => [Number(pid), Number(stamp)]);
    const pids = [...new Set(lines.map(([pid]) => pid))].sort((a, b) => a - b);
    const stamps = lines.map(([, stamp]) => stamp).sort((a, b) => a - b);
    const perSecond = new Map<number, number>();
    for (const stamp of stamps) {
      const second = Math.floor(stamp / 1000);
      perSecond.set(second, (perSecond.get(second) ?? 0) + 1);
    }
    const worst = Math.max(...perSecond.values());
    // The count first: the rate assertion below passes on a partial log - fewer calls can only look calmer - so a run where the children never finished would
    // have reported the limit as proven. This line is what stops that (it is how run 50378123542 reported `worst <= 20` while the wait above had timed out).
    check(`all ${JOBS} provider calls were counted, not fewer`, stamps.length === JOBS, { stamps: stamps.length, worst, markers: raw.filter((line) => !/^\d+ \d+$/.test(line)).slice(0, 12) });
    // **Two processes, not one process twice.** A child that registers a worker and consumes nothing leaves the other one to write all sixty lines, and every
    // assertion above still passes - on one process's own bucket, which is the per-process limiter this section exists to rule out. The pids are the evidence
    // that both children contributed; a mutation that makes one child's processor a no-op reds this line and nothing else.
    // Three workers were up before the work existed (the wait above), and the stamps say how many of them actually called the
    // provider. Two is the assertion that rules out a single process's own bucket; which worker claims which job is the
    // driver's choice, so a third contributing is reported rather than required - an assertion on it would be flaky, and a
    // flaky assertion here would be a lie about the property.
    const starts = raw.filter((line) => line.startsWith('start '));
    const offsets = starts.map((line) => Number(/offset=(\d+)/.exec(line)?.[1] ?? '-1'));
    check('three workers were up, at three different start offsets, before any job was enqueued', starts.length === 3 && new Set(offsets).size === 3, { starts: starts.length, offsets });
    check('at least two of the three processes contributed, not one process sixty times', pids.length >= 2, { pids, startOffsets });
    check(`${JOBS} provider calls never exceeded ${PER_SECOND} in any second across three processes that started at different moments`, worst <= PER_SECOND, {
      worst,
      seconds: [...perSecond.entries()].map(([second, count]) => `${second}:${count}`),
    });
    await cleanup();
  }

  for (const [name, expected] of Object.entries(SECTIONS)) {
    const ran = perSection.get(name) ?? 0;
    checks += 1;
    if (ran >= expected) {
      console.log(`  ok  ${name}: all ${expected} checks ran`);
    } else {
      failures.push(`${name}: ${ran} of ${expected} checks ran`);
      console.log(`  FAIL ${name}: ${ran} of ${expected} checks ran`);
    }
  }

  console.log(`\n${checks - failures.length}/${checks} checks passed`);
  if (failures.length) {
    console.log('failed:', failures.join('; '));
    process.exit(1);
  }
  process.exit(0);
};

run().catch(async (error) => {
  console.error('queue driver check threw:', error);
  await cleanup().catch(() => undefined);
  process.exit(1);
});
