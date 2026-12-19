/**
 * One of the three processes in the provider-limit check (`queue-driver-check.ts` runs three of these against one queue, each starting at its own random
 * offset - 079 #280: children spawned together only proved the window for a simultaneous start).
 *
 * It exists as its own file because the property is about **separate processes**: a shared in-process bucket passes a multi-client test in one process and fails
 * the requirement, so the check has to be real workers with real connections, counting what they actually send.
 *
 *   QUEUE_NAME=... LOG_FILE=... [START_DELAY_MS=...] npx tsx scripts/queue-provider-limit-child.ts
 */
import fs from 'fs';
import { pgQueue, pgWorker } from '../src/shared/queue.pg';

const name = process.env.QUEUE_NAME as string;
const logFile = process.env.LOG_FILE as string;
/** The parent's jitter, so the three children do not line their windows up. Not a wait for a condition: the offset is the point. */
const startDelayMs = Number(process.env.START_DELAY_MS ?? '0');

(async () => {
  if (startDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, startDelayMs));
  // `start <pid>` first, then a line per provider call. The parent counts only the two-number lines, so these are markers: when a run reaches zero stamps with
  // both children alive - which is what CI reported on 2026-12-18, `stamps: 0, pids: []` - the file now says whether a child got as far as a registered worker.
  // The environment is written down rather than assumed: the limiter is the request path's, and in the postgres profile it connects as the store role, so a child
  // without `LIMITER_STORE` and `DATABASE_SESSION_STORE_URL` has a worker that cannot make a provider call at all.
  const store = process.env.DATABASE_SESSION_STORE_URL ?? '';
  fs.appendFileSync(logFile, `start ${process.pid} offset=${startDelayMs} limiter=${process.env.LIMITER_STORE ?? 'unset'} store=${store ? 'set' : 'unset'} user=${(/:\/\/([^:]+):/.exec(store) ?? [, 'none'])[1]}\n`);
  const queue = pgQueue<{ n: number }>(name, { attempts: 1 });
  await queue.waitUntilReady();
  fs.appendFileSync(logFile, `ready ${process.pid}\n`);
  const worker = pgWorker<{ n: number }>(name, async () => {
    // A marker on each side of the provider call: `calling` then the plain stamp. A run with `calling` and no stamp means the call itself threw; a run with
    // `ready` and neither means the worker never claimed a job.
    fs.appendFileSync(logFile, `claimed ${process.pid}\n`);
    fs.appendFileSync(logFile, `calling ${process.pid} ${Date.now()}\n`);
    // One line per provider call: the pid and the time. The parent buckets the times by second and asserts the rate, and it needs the pids because a rate
    // measured on one process's own bucket is exactly what this section exists to rule out - sixty lines from one child would look the same as thirty from each.
    fs.appendFileSync(logFile, `${process.pid} ${Date.now()}\n`);
  }, { concurrency: 30, limiter: { max: 20, duration: 1000 }, queueDefaults: { attempts: 1 } });
  // Stay alive until the parent kills the process.
  setInterval(() => undefined, 1000);
  process.on('SIGTERM', () => {
    void worker.close().finally(() => process.exit(0));
  });
})().catch((error) => {
  console.error('provider-limit child failed:', error);
  process.exit(1);
});
