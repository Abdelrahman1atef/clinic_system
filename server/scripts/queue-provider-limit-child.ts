/**
 * One of the two processes in the provider-limit check (`queue-driver-check.ts` runs two of these against one queue).
 *
 * It exists as its own file because the property is about **two processes**: a shared in-process bucket passes a two-client test in one process and fails the
 * requirement, so the check has to be two real workers with two real connections, counting what they actually send.
 *
 *   QUEUE_NAME=... LOG_FILE=... npx tsx scripts/queue-provider-limit-child.ts
 */
import fs from 'fs';
import { pgQueue, pgWorker } from '../src/shared/queue.pg';

const name = process.env.QUEUE_NAME as string;
const logFile = process.env.LOG_FILE as string;

(async () => {
  const queue = pgQueue<{ n: number }>(name, { attempts: 1 });
  await queue.waitUntilReady();
  const worker = pgWorker<{ n: number }>(name, async () => {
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
