/**
 * 079 (#269): what a module may ask of its queue, written down once so the queue can move from Redis to the database the clinic already has without every module
 * learning a second vocabulary.
 *
 * The interface is deliberately the union of what the twelve queues actually use - not BullMQ's API and not pg-boss's. Three things in it exist because the modules
 * need them rather than because a backend has them: `retryFailed`/`retryFailedFresh` (two retries with two meanings, see below), `addBulk` (a campaign enqueues
 * thousands of messages at once) and the two errors in `queue-errors.ts` (a permanent failure, and a job that waits for a send window).
 *
 * `attemptsStarted` used to be here. It was BullMQ's count of attempts started *through* a reset, the audit reconcile guard read it, and pg-boss has no such
 * quantity - `retryCount` is reset with the job. The guard moved to a round count in the job's own payload (#269), nothing read the field afterwards, and it was
 * the one place where the two backends answered the same question differently, so it is gone rather than documented.
 */
export interface JobOptions {
  /** Idempotency key: sending the same id twice is one job. */
  jobId?: string;
  /** Milliseconds to wait before the job may run. */
  delay?: number;
  /** Total attempts, this one included. */
  attempts?: number;
  backoff?: { type: 'exponential' | 'fixed'; delay: number };
  removeOnComplete?: boolean;
  /** Keep a failed job for this long (milliseconds) or keep at most this many. */
  removeOnFail?: number | { age: number };
  priority?: number;
}

/**
 * What a stored job reports about the options it was queued with, as the backend holds them *now* rather than as the caller sent them.
 *
 * Narrower than `JobOptions` on purpose: these are the four both backends can answer for a job that already exists. Listing the rest would invite a caller to read
 * `delay` or `removeOnFail` back and get `undefined` from the database driver, which is the same class of bug as the one this interface was widened to fix: a job's
 * idempotency key and its backoff used to be dropped on the way out and read back as `undefined` from the hosted profile.
 */
export interface JobOptionsSeen {
  /** The idempotency key the job was sent with: BullMQ's `jobId`, pg-boss's `singletonKey`. */
  jobId?: string;
  /** Total attempts, this one included, read from the job itself - a module may give one job more attempts than its queue's default. */
  attempts?: number;
  /**
   * The retry delay the backend will actually use, in milliseconds. Two differences a caller has to be able to see rather than discover: pg-boss keeps whole
   * seconds with a floor of one, so a backoff shorter than a second comes back as 1000, and a job sent with no backoff at all still comes back with that one-second
   * minimum, because it is the delay the database driver will use. The type stays the seam's own two names: pg-boss's `retryBackoff` is a boolean, so those are the
   * only two the seam can write, and a name BullMQ would accept from outside the seam is reported as `fixed` with its delay intact.
   */
  backoff?: { type: 'exponential' | 'fixed'; delay: number };
  priority?: number;
}

export interface QueueJob<T> {
  id: string;
  name: string;
  data: T;
  /** Attempts made so far, this one included once it is running. */
  attemptsMade: number;
  opts: JobOptionsSeen;
}

/** The states a job can be asked about. `waiting` and `delayed` are the same row in the database driver, split by `start_after`. */
export type QueueState = 'waiting' | 'active' | 'delayed' | 'failed' | 'completed' | 'prioritized';

export interface QueueCounts {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  /** The hosted profile's priority set; the database driver has no separate set and reports the queued jobs it holds. */
  prioritized?: number;
}

export interface WorkerOptions {
  concurrency?: number;
  /** Provider calls per second. Only the message worker sets it, and only the driver can enforce it. */
  limiter?: { max: number; duration: number };
  /**
   * The queue's own defaults, the same object its `createQueue` gets. The driver that creates the queue first decides how it is created (pg-boss creates a queue
   * once and ignores later definitions), so the worker has to be able to say the same thing the queue handle says - otherwise which side starts first would decide
   * the queue's attempt limit, expiry and dead-letter retention.
   */
  queueDefaults?: JobOptions;
}

export type JobProcessor<T> = (job: QueueJob<T>) => Promise<unknown>;

/** One job of an `addBulk`: the queue's `add`, for a list. */
export interface QueueJobInput<T> {
  name: string;
  data: T;
  options?: JobOptions;
}

export interface AppQueue<T> {
  add(name: string, data: T, options?: JobOptions): Promise<string | undefined>;
  /** `add` for a list - a campaign's messages, a recovery sweep - in one call rather than a round trip each. */
  addBulk(jobs: QueueJobInput<T>[]): Promise<void>;
  /** A cron entry that enqueues `name` on `pattern`. Upsert: calling it twice leaves one entry. */
  upsertJobScheduler(name: string, pattern: string, options?: { attempts?: number }): Promise<void>;
  getJobCounts(...states: (keyof QueueCounts)[]): Promise<QueueCounts>;
  getFailed(start: number, end: number): Promise<QueueJob<T>[]>;
  /** The backend's own state for one job (`failed`, `completed`, `active`, ...), or undefined when it is gone. */
  getJobState(id: string): Promise<string | undefined>;
  /** How many jobs are in the failed set. */
  getFailedCount(): Promise<number>;
  /** One job by id, wherever it is - queued, running, done, or in the failed set. */
  getJob(id: string): Promise<QueueJob<T> | undefined>;
  /** The jobs in one state (or several), in the backend's own order, between `start` and `end` (inclusive, like BullMQ's ranges). */
  getJobs(state: QueueState | QueueState[], start?: number, end?: number): Promise<QueueJob<T>[]>;
  /** The schedule registered for `name`, or undefined. The seam's vocabulary, not a backend's scheduler record. */
  getJobScheduler(name: string): Promise<{ pattern: string } | undefined>;
  /** How many schedules are registered on this queue. */
  getJobSchedulersCount(): Promise<number>;
  /** Removes the schedule registered for `name`. */
  removeJobScheduler(name: string): Promise<void>;
  /** Drops every job this queue holds, in every state (test isolation). `force` is the hosted profile's acknowledgement, not a decision the seam makes. */
  obliterate(options?: { force?: boolean }): Promise<void>;
  /**
   * Puts a failed job back in the queue **without** touching its attempt count - the console's retry, which means "try this one again now".
   *
   * Kept separate from `retryFailedFresh` on purpose: they are different operations with different meanings, and a single `retry(job, fresh?)` would let a caller
   * pick the wrong one without noticing. The audit reconciler needs the fresh one; nothing else does.
   */
  retryFailed(job: QueueJob<T>): Promise<void>;
  /**
   * Puts a failed job back with a fresh set of attempts - the audit reconciler's retry, which means "this round failed, give it another full set".
   *
   * Its caller must not depend on the backend's attempt counter surviving this: pg-boss resets `retryCount` on requeue and BullMQ only does when asked, so a guard
   * written on it changes meaning with the backend. Instead the requeue **writes the payload the caller hands it**, in the same write that puts the job back:
   * `transform` is where a caller that counts rounds increments its own field. Doing it in the worker instead would leave every path that requeues without the
   * worker - this one, a drain and re-add - moving the job back without moving the count, which is a poison job behind a guard that reads zero.
   *
   * The field belongs to the caller's job type, not to the queue: the audit reconciler caps its rounds at five, and the console's retry has no cap, so a single
   * queue-wide counter would give the console a limit it never had.
   */
  retryFailedFresh(job: QueueJob<T>, transform?: (data: T) => T): Promise<void>;
  waitUntilReady(): Promise<void>;
  /** Drops every waiting job (test isolation). */
  drain(): Promise<void>;
  /** Drops the failed set (test isolation). */
  clearFailed(limit?: number): Promise<void>;
  close(): Promise<void>;
}

export interface AppWorker<T> {
  on(event: 'active' | 'failed' | 'completed' | 'error', listener: (job: QueueJob<T> | undefined, error?: Error) => void): AppWorker<T>;
  close(): Promise<void>;
}
