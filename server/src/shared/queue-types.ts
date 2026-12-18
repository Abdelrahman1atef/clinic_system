/**
 * 079 (#269): what a module may ask of its queue, written down once so the queue can move from Redis to the database the clinic already has without every module
 * learning a second vocabulary.
 *
 * The interface is deliberately the union of what the twelve queues actually use - not BullMQ's API and not pg-boss's. Two things in it exist because the modules
 * need them rather than because a backend has them: `retryFailed` (the audit reconcile loop puts a failed job back with fresh attempts) and `moveToDelayed` (the
 * message worker parks a job until its send window opens).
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

export interface QueueJob<T> {
  id: string;
  name: string;
  data: T;
  /** Attempts made so far, this one included once it is running. */
  attemptsMade: number;
  /** Attempts started, which survives a reset - the audit reconcile loop counts rounds with it. */
  attemptsStarted: number;
  opts: { attempts?: number };
}

export interface QueueCounts {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
}

export interface WorkerOptions {
  concurrency?: number;
  /** Provider calls per second. Only the message worker sets it, and only the driver can enforce it. */
  limiter?: { max: number; duration: number };
}

export type JobProcessor<T> = (job: QueueJob<T>) => Promise<void>;

export interface AppQueue<T> {
  add(name: string, data: T, options?: JobOptions): Promise<string | undefined>;
  /** A cron entry that enqueues `name` on `pattern`. Upsert: calling it twice leaves one entry. */
  upsertJobScheduler(name: string, pattern: string, options?: { attempts?: number }): Promise<void>;
  getJobCounts(...states: (keyof QueueCounts)[]): Promise<QueueCounts>;
  getFailed(start: number, end: number): Promise<QueueJob<T>[]>;
  /** Puts a failed job back in the queue; `fresh` restarts its attempt count (the audit reconcile loop). */
  retryFailed(job: QueueJob<T>, fresh?: boolean): Promise<void>;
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
