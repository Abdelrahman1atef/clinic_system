/**
 * D3 P3 (process roles): one image, three ways to run it. `all` (the default, and today's behaviour) serves HTTP and runs the queue
 * workers and schedulers in one process; `api` serves HTTP only; `worker` runs the workers and schedulers only - so a platform can scale
 * or restart the web tier and the background jobs apart (and a cron-only host can run just the `*-tick` CLIs).
 */
export const PROCESS_ROLES = ['all', 'api', 'worker'] as const;
export type ProcessRole = (typeof PROCESS_ROLES)[number];

/** Whether this process binds the HTTP port. */
export const runsApi = (role: ProcessRole): boolean => role === 'all' || role === 'api';

/** Whether this process owns the BullMQ workers and schedulers (exactly one role set per deployment must - or every job would run twice). */
export const runsWorkers = (role: ProcessRole): boolean => role === 'all' || role === 'worker';
