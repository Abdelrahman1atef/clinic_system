import type { JobResult, JobWithMetadata, PgBoss, QueueResult, SendOptions } from 'pg-boss';
import { env } from '../config/env';
import { hitWindow } from './rate-limit';
import { logger } from '../config/logger';
import { JobDeferred, UnrecoverableError } from './queue-errors';
import type { AppQueue, AppWorker, JobOptions, JobProcessor, QueueCounts, QueueJob, QueueJobInput, WorkerOptions } from './queue-types';

/**
 * 079 (#269): the local profile's queue - pg-boss on the database the clinic already has, so a clinic's own machine needs no Redis.
 *
 * **This connection is deliberately the widest one in the codebase, and it is not scoped the way the stores are.** It connects with
 * `DATABASE_BYPASS_URL ?? DATABASE_URL` because the queue is cross-tenant by nature: one worker drains every clinic's jobs, and a job's own module reads its
 * organisation through the bypass client and then runs as it. Tenant scoping here is the row-level-security path *inside* the job, not the connection.
 *
 * **The driver issues no statement of its own.** Every statement comes from pg-boss, which is constructed with `schema: 'pgboss'` and therefore works inside its
 * own schema and nothing else - counts, failed jobs, retries, drains and deletes all go through its API. That is the whole of the protection today, and it is
 * stated that way on purpose: this connection *could* reach a clinic table, because the role it uses is the bypass role. What is true is that nothing in this
 * module asks it to. `tests/architecture/queue-statement-source.test.ts` asserts exactly that sentence - no raw SQL in this file, pg-boss the only statement
 * source - and #279 records the end state this is not yet: a dedicated `app_queue` role with DML on `pgboss.*` only, which is what would make the connection
 * itself narrow rather than merely unused.
 *
 * Four things are not a rename from BullMQ, and each is written down where it happens:
 *
 * 1. **Expiry is a queue option.** `createQueue(name, { expireInSeconds })`, not a send option: a queue created without it holds a killed worker's job for the 900
 *    second default (#266 measured exactly that).
 * 2. **Retries are `retryLimit`/`retryDelay` at send time**, and a job that exhausts them goes to the dead-letter queue rather than staying in `failed`. BullMQ's
 *    retention of failed jobs is a count; pg-boss's is a time (`deleteAfterSeconds` on the dead-letter queue), so a count becomes {@link DEFAULT_DEAD_LETTER_SECONDS}
 *    - a bounded window either way, and the only retention pg-boss can express.
 * 3. **The provider rate limit is the shared Postgres limiter, not an in-process bucket.** `provider:<name>` is the same atomic window the request path uses, so
 *    three workers allow twenty calls a second between them rather than sixty. A local bucket would be a smoothing device at best; it is not the guarantee.
 *    Two consequences worth knowing before configuring a local profile: the limiter reads `LIMITER_STORE`, and in the postgres profile it connects through
 *    `DATABASE_SESSION_STORE_URL` as the store role (#271) - so a queue with a limiter needs both set, and a refusal is retried rather than slept through
 *    (sleeping and then calling is the burst the window exists to prevent).
 * 4. **A parked job is a re-send.** `startAfter` replaces `moveToDelayed`: a processor that throws {@link JobDeferred} gets a fresh row at the window's opening and
 *    the row it was holding completes, so the attempt is not used.
 */
const QUEUE_EXPIRY_SECONDS = 15 * 60;
const DEFAULT_ATTEMPTS = 3;
/**
 * BullMQ's `removeOnFail: 1000` is a count and pg-boss has no count, so a failed job is kept for a time instead - a week on the low-volume queues, a day on the
 * high-volume ones, where a week of failures on a busy installation would be hundreds of thousands of rows in the database the clinic is also working in. The
 * count itself is restored by {@link trimDeadLetter}, which the daily cleanup runs.
 */
const DEFAULT_DEAD_LETTER_SECONDS = 7 * 24 * 3600;
const BUSY_DEAD_LETTER_SECONDS = 24 * 3600;
/** The queues that fail in bulk when something is wrong: a campaign's sends, the minute tick, an import's rows. */
const BUSY_QUEUES = ['messages', 'communication', 'campaigns', 'patient-imports'];
const deadLetterSecondsFor = (name: string) => (BUSY_QUEUES.some((base) => name.startsWith(base)) ? BUSY_DEAD_LETTER_SECONDS : DEFAULT_DEAD_LETTER_SECONDS);
/** pg-boss's own minimum for a dead-letter row is 60 seconds; anything shorter would delete a job before an operator could see it. */
const MIN_RETENTION_SECONDS = 60;

/** What a queue is created with. pg-boss creates a queue once and ignores later definitions, so both sides that can create it must say the same thing. */
interface QueueSettings {
  attempts: number;
  deadLetterSeconds: number;
}

let boss: PgBoss | null = null;
const created = new Set<string>();

const settingsOf = (name: string, defaults: JobOptions = {}): QueueSettings => {
  const retention = defaults.removeOnFail;
  return {
    attempts: defaults.attempts ?? DEFAULT_ATTEMPTS,
    deadLetterSeconds: typeof retention === 'object' && retention ? Math.max(MIN_RETENTION_SECONDS, Math.round(retention.age / 1000)) : deadLetterSecondsFor(name),
  };
};

/** The variable the queue's own role is configured through. Named here so the refusal and the health check say the same thing. */
export const QUEUE_URL_VARIABLE = 'DATABASE_QUEUE_URL';

/** Whether the queue has its own role configured. Readiness reports an installation that does not as not-ready. */
export const queueRunsOnOwnRole = (): boolean => !!env.DATABASE_QUEUE_URL;

const client = async (): Promise<PgBoss> => {
  if (boss) return boss;
  // 079 (#279): **the connection is the queue's own role, and there is no fallback.** A fallback to the bypass URL is what the issue exists to end: the queue
  // would quietly keep the widest connection in the codebase, and the only thing left saying otherwise would be a test that reads this file. Checked before the
  // dynamic import so the refusal does not depend on the package being loadable.
  if (!env.DATABASE_QUEUE_URL) {
    throw new Error(
      `${QUEUE_URL_VARIABLE} is not set: the queue connects as app_queue, which has DML on pgboss.* and no privilege in public. ` +
        'Set it to the role\'s connection string (the installer provisions the role and sets this); there is deliberately no fallback to the bypass connection.',
    );
  }
  // Loaded on demand: `pg-boss` is ESM-only, and a static import puts it in the module graph of every file that imports the facade - including a Jest run that will
  // never use this driver, which then fails to load the package at all.
  const { PgBoss } = await import('pg-boss');
  const connectionString = env.DATABASE_QUEUE_URL;
  const instance = new PgBoss({
    connectionString,
    schema: 'pgboss',
    // **The schema and its objects belong to the installer, not to a runtime process.** `migrate: false` makes pg-boss skip its own installation and use what is
    // there; `src/cli/queue-schema.ts` is the step that creates it, as the owner, and grants `app_queue` through the owner's default privileges.
    migrate: false,
    // **The schema belongs to the migration, not to this constructor.** pg-boss's install begins with `CREATE SCHEMA IF NOT EXISTS pgboss`, and PostgreSQL
    // checks that statement against `CREATE` on the *database* before its `IF NOT EXISTS` short circuit - so a login role is refused with `permission denied
    // for database` even when the schema exists and is granted to it (measured on PostgreSQL 16, pg-boss 10). `20261219030000_queue_schema` creates and
    // grants the schema instead; the other way to satisfy the statement would be `CREATE` on the database for `clinic_app` and `clinic_bypass`, which is the
    // privilege to make any schema at all. Without the schema this line fails loudly and immediately, which is the right failure: a fresh install either ran
    // the migrations or has no queue.
    createSchema: false,
    // One process supervises and schedules in the hosted profile's shape; a clinic install runs one API container, so it does both.
    supervise: true,
    schedule: true,
    // **The maintenance pass is what makes `deleteAfterSeconds` and the expiry sweep happen at all**, and pg-boss's default is 24 hours - so a dead-letter row
    // kept for a minute, or a job from a killed worker whose expiry is 15, sits there for a day and every retention test measures the default rather than the
    // setting. A minute is short enough to be observable and long enough not to be a busy loop.
    maintenanceIntervalSeconds: 60,
  });
  instance.on('error', (error: Error) => logger.error('pg-boss error', { message: error.message }));
  await instance.start();
  boss = instance;
  return instance;
};

const deadLetterOf = (name: string) => `${name}.dead`;

/** Creates the queue (and its dead-letter queue) once per process; every later call is a no-op. */
const ensureQueue = async (name: string, settings: QueueSettings): Promise<PgBoss> => {
  const instance = await client();
  if (!created.has(name)) {
    // **`retentionSeconds` is the one that expires a dead-letter row.** A dead-lettered job is a *queued* row in the dead-letter queue - pg-boss inserts it in
    // `created` with `completed_on` NULL (`insertDeadLetterJob`) - and its `keep_until` comes from the queue's `retentionSeconds`, while `deleteAfterSeconds`
    // only ever measures `completed_on + deletion_seconds`. Setting only `deleteAfterSeconds`, which is what this did, left every dead-letter row to the 24-hour
    // default: the retention the caller asked for reached the queue row and nothing acted on it, which is what the driver check found in CI (2026-12-18). Both
    // are set now - `retentionSeconds` for the queued copy, `deleteAfterSeconds` for anything that finishes inside this queue.
    const deadLetter = {
      expireInSeconds: QUEUE_EXPIRY_SECONDS,
      retentionSeconds: settings.deadLetterSeconds,
      deleteAfterSeconds: settings.deadLetterSeconds,
    };
    await instance.createQueue(deadLetterOf(name), deadLetter);
    // `createQueue` ignores a queue that already exists - pg-boss creates it once and never redefines it - so an installation that already has this dead-letter
    // queue would keep whatever window it was made with (pg-boss's 14-day default) for every row it writes from now on. Updating it makes the retention the
    // caller asked for true on a database that predates this line, not only on a fresh one.
    await instance.updateQueue(deadLetterOf(name), deadLetter);
    await instance.createQueue(name, {
      expireInSeconds: QUEUE_EXPIRY_SECONDS,
      retryLimit: Math.max(0, settings.attempts - 1),
      retryDelay: 1,
      deadLetter: deadLetterOf(name),
    });
    created.add(name);
  }
  return instance;
};

const asJob = <T>(
  queue: string,
  row: Pick<JobWithMetadata<T>, 'id' | 'name' | 'data' | 'retryCount' | 'retryLimit' | 'singletonKey' | 'retryDelay' | 'retryBackoff'> & { priority?: number },
): QueueJob<T> => ({
  id: row.id,
  name: row.name ?? queue,
  data: row.data,
  // The attempt the worker is holding: `retryCount` rises by one each time a job is claimed after an attempt started, so the number BullMQ reported as
  // `attemptsMade` is this plus one, and the job's own limit is `retryLimit + 1` - read from the job, not from the queue's default, because a module may give one
  // job more attempts than its queue's default (the message queue gives four).
  attemptsMade: row.retryCount + 1,
  // The job's own options as the row holds them: `singletonKey` is the idempotency key the caller sent as `jobId`, and `retryDelay` is in whole seconds with a
  // floor of one, so a backoff under a second reads back as 1000 and a job sent with none reads back with that floor - it is the delay this driver will use.
  opts: {
    jobId: row.singletonKey ?? undefined,
    attempts: row.retryLimit + 1,
    backoff: row.retryDelay > 0 ? { type: row.retryBackoff ? 'exponential' : 'fixed', delay: row.retryDelay * 1000 } : undefined,
    priority: row.priority,
  },
});

const sendOptions = (options: JobOptions = {}, attempts: number): SendOptions => {
  const out: SendOptions = {
    retryLimit: Math.max(0, attempts - 1),
    retryDelay: Math.max(1, Math.round((options.backoff?.delay ?? 1000) / 1000)),
    retryBackoff: options.backoff?.type === 'exponential',
  };
  if (options.delay) out.startAfter = Math.max(1, Math.round(options.delay / 1000));
  if (options.jobId !== undefined) out.singletonKey = options.jobId;
  if (options.priority !== undefined) out.priority = options.priority;
  return out;
};

/**
 * The four numbers a console shows, read from `pgboss.job` directly. `getQueues()` reports zeros here - it answers from the queue monitor's pass rather than from
 * the table - and a health screen that says "nothing waiting" while a backlog sits in the table is the one thing this queue must never say.
 *
 * `waiting` is what can run now; a queued job whose `start_after` is still ahead is `delayed`, which is pg-boss's `created` state split by time rather than a
 * state of its own.
 *
 * **These two reads are the driver's own statements, and they run on the queue's connection - not on `bypassDb`.** They used to go through the bypass client,
 * which made the module's claim true of the statement and false of the call path: the SQL named `pgboss.job` and the connection behind it was the widest one in
 * the codebase, in the file whose premise is that there is no fallback to it. `getDb()` is pg-boss's own handle on the pool it opened with
 * `DATABASE_QUEUE_URL`, so the statement and the privilege that runs it are now the same object. `app_queue` has `SELECT` on `pgboss.*`; nothing here could
 * reach a clinic table even if the SQL said so.
 */
const liveCounts = async (instance: PgBoss, name: string): Promise<Omit<QueueCounts, 'failed'>> => {
  const { rows } = await instance.getDb().executeSql(
    `SELECT state, (start_after > now()) AS deferred, count(*) AS n
       FROM pgboss.job WHERE name = $1 GROUP BY state, deferred`,
    [name],
  ) as { rows: { state: string; deferred: boolean; n: string }[] };
  const counts = { waiting: 0, active: 0, delayed: 0 };
  for (const row of rows) {
    const n = Number(row.n);
    if (row.deferred) counts.delayed += n;
    else if (row.state === 'active') counts.active += n;
    else if (row.state === 'created' || row.state === 'retry') counts.waiting += n;
  }
  return counts;
};

/** Every row in a dead-letter queue is a job that used up its attempts, whatever state pg-boss gave the copy. */
const deadLetterSize = async (instance: PgBoss, dead: string): Promise<number> => {
  const { rows } = await instance.getDb().executeSql('SELECT count(*) AS n FROM pgboss.job WHERE name = $1', [dead]) as {
    rows: { n: string }[];
  };
  return Number(rows[0]?.n ?? 0);
};

export const pgQueue = <T>(name: string, defaults: JobOptions = {}): AppQueue<T> => {
  const settings = settingsOf(name, defaults);
  const attemptsOf = (options?: JobOptions) => options?.attempts ?? settings.attempts;
  const dead = deadLetterOf(name);

  return {
    add: async (_jobName, data, options) => {
      const instance = await ensureQueue(name, settings);
      const id = await instance.send(name, data as object, sendOptions(options, attemptsOf(options)));
      return id ?? undefined;
    },
    addBulk: async (jobs: QueueJobInput<T>[]) => {
      if (jobs.length === 0) return;
      const instance = await ensureQueue(name, settings);
      await instance.insert(
        name,
        jobs.map((job) => ({ name: job.name, data: job.data as object, ...sendOptions(job.options, attemptsOf(job.options)) })),
      );
    },
    upsertJobScheduler: async (jobName, pattern, options) => {
      const instance = await ensureQueue(name, settings);
      // `schedule` upserts on (name, key), so a restart or a second server keeps one entry - the same promise `upsertJobScheduler` makes on BullMQ.
      await instance.schedule(name, pattern, { name: jobName } as object, { retryLimit: Math.max(0, (options?.attempts ?? settings.attempts) - 1) });
    },
    getJobCounts: async (...states) => {
      const instance = await ensureQueue(name, settings);
      const wanted = states.length ? states : (['waiting', 'active', 'delayed', 'failed'] as (keyof QueueCounts)[]);
      const out: QueueCounts = { waiting: 0, active: 0, delayed: 0, failed: 0 };
      if (wanted.includes('waiting') || wanted.includes('active') || wanted.includes('delayed')) {
        const counts = await liveCounts(instance, name);
        out.waiting = counts.waiting;
        out.active = counts.active;
        out.delayed = counts.delayed;
      }
      if (wanted.includes('failed')) out.failed = await deadLetterSize(instance, dead);
      return out;
    },
    getFailed: async (start, end) => {
      const instance = await ensureQueue(name, settings);
      const limit = Math.max(0, end - start + 1);
      // A dead-lettered job is a **new row in the dead-letter queue** - the original stays failed where it was - and a new row starts in `created`, not `failed`.
      // Filtering on `failed` here is what made the first version report an empty failed set while the dead-letter queue held the job.
      const rows = await instance.findJobs<T>(dead, { orderBy: { createdOn: 'asc' }, limit });
      return rows.slice(start).map((row) => asJob<T>(name, row));
    },
    getJobState: async (id) => {
      const instance = await ensureQueue(name, settings);
      // A job that used up its attempts is in the dead-letter queue, which is the one place the audit durability case looks for it.
      const [live] = await instance.findJobs(name, { where: { id }, limit: 1 });
      if (live) return live.state;
      // In the dead-letter queue it is the module's "failed": that is the state it used up its attempts in, whatever pg-boss calls a fresh dead-letter row.
      const [deadRow] = await instance.findJobs(dead, { where: { id }, limit: 1 });
      return deadRow ? 'failed' : undefined;
    },
    getFailedCount: async () => {
      const instance = await ensureQueue(name, settings);
      return deadLetterSize(instance, dead);
    },
    retryFailed: async (job) => {
      const instance = await ensureQueue(name, settings);
      // "Try this one again now", with what is left of its attempts: a copy goes back to the live queue and the dead-letter row is removed. `retry` would be the
      // in-place call, but it only acts on a row in `failed`, and a dead-lettered job is a fresh `created` row in the dead-letter queue.
      const [row] = await instance.findJobs<T>(dead, { where: { id: job.id }, limit: 1 });
      if (!row) return;
      const left = Math.max(1, (job.opts.attempts ?? settings.attempts) - job.attemptsMade);
      // The original id is the singleton key, so a second attempt at the same requeue - the console pressed twice, or this run retried after a crash - is one
      // job in the live queue rather than two. See `retryFailedFresh` for what the pair of writes does and does not guarantee.
      await instance.send(name, row.data as object, { ...sendOptions({ attempts: left }, left), singletonKey: job.id });
      await instance.deleteJob(dead, job.id);
    },
    retryFailedFresh: async (job, transform) => {
      const instance = await ensureQueue(name, settings);
      const [row] = await instance.findJobs<T>(dead, { where: { id: job.id }, limit: 1 });
      if (!row) return;
      // The transformed payload goes out **in the send itself**, so "back in the queue" and "rounds + 1" are one write: there is no moment where a job is
      // requeued with its old count. The dead-letter row is deleted afterwards, and that is the part that is not atomic - a crash between the two leaves the job
      // in the live queue *and* the dead-letter row still present. Two things bound the damage: the send carries the original job id as its singleton key, so
      // requeueing the same job again while the copy is still queued is a no-op rather than a second copy, and the leftover row is exactly what the console shows
      // until someone retries or trims it. It is at-least-once with a deterministic key, not exactly-once, and the caller's work has to be idempotent - which is
      // the rule every queue handler in this application already follows (rule 4).
      await instance.send(name, (transform ? transform(row.data) : row.data) as object, {
        ...sendOptions({ attempts: (job.opts.attempts ?? settings.attempts) }, job.opts.attempts ?? settings.attempts),
        singletonKey: job.id,
      });
      await instance.deleteJob(dead, job.id);
    },
    getJob: async (id) => {
      const instance = await ensureQueue(name, settings);
      for (const queue of [name, dead]) {
        const [row] = await instance.findJobs<T>(queue, { where: { id }, limit: 1 });
        if (row) return asJob<T>(name, row);
      }
      return undefined;
    },
    getJobs: async (state, start = 0, end = -1) => {
      const instance = await ensureQueue(name, settings);
      const wanted = Array.isArray(state) ? state : [state];
      const limit = end < 0 ? 1000 : Math.max(0, end - start + 1);
      // pg-boss's states are created/retry/active/completed/cancelled/failed; `waiting` and `delayed` are both `created`, split by `start_after`, and a failed job
      // is a row in the dead-letter queue. Asking for `delayed` therefore returns the queued set - `getJobCounts` is the call that tells the two apart by time,
      // because it is the one that reads `start_after`.
      const rows = [];
      if (wanted.includes('failed')) rows.push(...(await instance.findJobs<T>(dead, { orderBy: { createdOn: 'asc' }, limit })));
      // The database driver keeps one queued set: `prioritized` is a hosted-profile state with no separate row here, so it reads as `created` with the rest.
      const live = wanted.filter((s) => s !== 'failed').map((s) => (s === 'waiting' || s === 'delayed' || s === 'prioritized' ? 'created' : s));
      if (live.length > 0) {
        const states = [...new Set(live)] as ('created' | 'active' | 'completed')[];
        const found = await instance.findJobs<T>(name, { limit });
        rows.push(...found.filter((row) => states.includes(row.state as never)));
      }
      return rows.slice(start).map((row) => asJob<T>(name, row));
    },
    getJobScheduler: async (jobName) => {
      const instance = await ensureQueue(name, settings);
      const [schedule] = await instance.getSchedules(name, jobName);
      return schedule ? { pattern: schedule.cron } : undefined;
    },
    getJobSchedulersCount: async () => {
      const instance = await ensureQueue(name, settings);
      return (await instance.getSchedules(name)).length;
    },
    removeJobScheduler: async (jobName) => {
      const instance = await ensureQueue(name, settings);
      await instance.unschedule(name, jobName);
    },
    obliterate: async () => {
      const instance = await ensureQueue(name, settings);
      await instance.deleteQueuedJobs(name);
      await instance.deleteStoredJobs(name);
      await instance.deleteStoredJobs(dead);
    },
    waitUntilReady: async () => {
      await ensureQueue(name, settings);
    },
    drain: async () => {
      const instance = await ensureQueue(name, settings);
      await instance.deleteQueuedJobs(name);
    },
    clearFailed: async () => {
      const instance = await ensureQueue(name, settings);
      await instance.deleteStoredJobs(dead);
    },
    /**
     * 079 (#153): pg-boss is a process-wide singleton with a supervisor, a scheduler and a maintenance pass, all of them timers - and until this was written,
     * closing a queue did nothing at all. So a command that finished its work never exited: `bootstrap.js` created the clinic, printed it, disconnected
     * Prisma and Redis, and then sat there because pg-boss was still watching a database nobody needed watched. The Windows setup waited on that process
     * forever, which is a setup that hangs instead of finishing.
     *
     * Stopping the instance is the whole of it, and it is safe because only the CLIs call this: the API runs until it is stopped and never closes a queue.
     */
    close: async () => {
      const instance = boss;
      boss = null;
      created.clear();
      if (instance) await instance.stop({ graceful: false }).catch(() => undefined);
    },
  };
};

export const pgWorker = <T>(name: string, processor: JobProcessor<T>, options: WorkerOptions = {}): AppWorker<T> => {
  const settings = settingsOf(name, options.queueDefaults);
  const listeners: { event: 'active' | 'failed' | 'completed' | 'error'; fn: (job: QueueJob<T> | undefined, error?: Error) => void }[] = [];
  let stopped = false;

  const emit = (event: 'active' | 'failed' | 'completed' | 'error', job?: QueueJob<T>, error?: Error) => {
    for (const listener of listeners) if (listener.event === event) listener.fn(job, error);
  };

  const acquire = async (): Promise<void> => {
    // The shared window, not a local bucket: twenty provider calls a second across every worker, enforced by the same atomic statement the request path uses.
    //
    // **A refusal is retried, never slept through.** Sleeping for the window and then proceeding is not a gate: every refused worker wakes at the same instant
    // and calls the provider together, which is the burst the window exists to prevent. The loop only leaves when a hit is actually granted.
    const window = options.limiter;
    if (!window) return;
    for (;;) {
      const result = await hitWindow(`provider:${name}`, window.max, Math.max(1, Math.round(window.duration / 1000)));
      if (result.allowed) return;
      await new Promise((resolve) => setTimeout(resolve, Math.max(50, result.resetSeconds * 1000)));
    }
  };

  const started = (async () => {
    const instance = await ensureQueue(name, settings);
    // **The handler never throws, and never settles a job itself.** Both were measured against a live database and both stop the loop: after a job reaches a
    // terminal failure - whether the handler threw or called `fail()` itself - pg-boss's worker stopped fetching, and the next job sat in `created` for good.
    // One message that used up its attempts would therefore have stopped the whole send worker for an installation, silently. `perJobResults` is the library's
    // answer: the handler says what happened to each job and the library settles them, so the loop is never asked to survive a rejection.
    await instance.work<T, unknown, { includeMetadata: true; perJobResults: true; batchSize: 1; localConcurrency: number }>(
      name,
      { includeMetadata: true, perJobResults: true, batchSize: 1, localConcurrency: Math.max(1, options.concurrency ?? 1) },
      async (rows: JobWithMetadata<T>[]): Promise<JobResult[]> => {
        const results: JobResult[] = [];
        for (const row of rows) {
          const job = asJob<T>(name, row);
          emit('active', job);
          try {
            await acquire();
            await processor(job);
            emit('completed', job);
            results.push({ id: row.id, status: 'completed' });
          } catch (error) {
            if (error instanceof JobDeferred) {
              // The send window: a fresh row at the window's opening, and the row this worker holds completes without using an attempt. The remaining attempts
              // travel with it, so parking a job does not hand it a new budget.
              const remaining = Math.max(0, (row.retryLimit ?? 0) - row.retryCount);
              await instance.send(name, row.data as object, {
                retryLimit: remaining,
                retryDelay: Math.max(1, row.retryDelay ?? 1),
                retryBackoff: row.retryBackoff ?? false,
                startAfter: Math.max(1, Math.ceil((error.retryAt.getTime() - Date.now()) / 1000)),
                ...(row.singletonKey ? { singletonKey: row.singletonKey } : {}),
              });
              emit('completed', job);
              results.push({ id: row.id, status: 'completed' });
              continue;
            }
            if (error instanceof UnrecoverableError) {
              // A permanent failure, or the last attempt the module allows: `deadletter` fails the job terminally and routes it to the dead-letter queue without
              // spending the retries the module has already decided against. The module has recorded why in its own row.
              emit('failed', job, error);
              results.push({ id: row.id, status: 'deadletter', output: { message: error.message } });
              continue;
            }
            emit('failed', job, error as Error);
            results.push({ id: row.id, status: 'failed', output: { message: (error as Error)?.message ?? String(error) } });
          }
        }
        return results;
      },
    );
  })();

  const handle: AppWorker<T> = {
    on: (event, listener) => {
      listeners.push({ event, fn: listener });
      return handle;
    },
    close: async () => {
      if (stopped) return;
      stopped = true;
      await started.catch(() => undefined);
      const instance = boss;
      if (instance) await instance.offWork(name).catch(() => undefined);
    },
  };
  return handle;
};

/**
 * Deletes the dead-letter rows beyond the newest `keep` of a queue, oldest first - the count bound BullMQ had (`removeOnFail: 1000`) and pg-boss cannot express.
 * Runs from the daily cleanup; a failure is the caller's to log, never a reason to fail the cleanup.
 */
export const trimDeadLetter = async (name: string, keep = 1000): Promise<number> => {
  const instance = await client();
  const rows = await instance.findJobs(deadLetterOf(name), { orderBy: { createdOn: 'asc' }, limit: 100_000 });
  const excess = rows.slice(0, Math.max(0, rows.length - keep));
  if (excess.length === 0) return 0;
  await instance.deleteJob(deadLetterOf(name), excess.map((row) => row.id));
  return excess.length;
};
