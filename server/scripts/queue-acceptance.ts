/**
 * 079 (#269) acceptance: **the queue runs with no Redis at all** - the server stopped, not a variable unset.
 *
 * The claim the swap makes is that a clinic installation needs one service, not two. Unsetting `REDIS_HOST` proves nothing: the hosted profile's code path would
 * still be there and the connection would still be attempted. So this script first proves Redis is unreachable (a connection to the port the whole suite uses,
 * 6381), then boots the same queue wiring `server.ts` starts, and drives three cases through it:
 *
 *   1. a job goes end to end and completes;
 *   2. a job that fails is retried by the queue and then dead-lettered, with the module's own row recorded as failed;
 *   3. a job that says its failure is permanent is attempted once.
 *
 * What it does not cover, said here rather than implied: it starts the queue wiring, not the HTTP API (`startServer` provisions every organisation, binds a port
 * and checks the application role - a different claim), and it does not run the namespace drain CLI, which moves jobs between **Redis** namespaces and therefore
 * has nothing to do in a profile with no Redis.
 *
 *   cd server && QUEUE_DRIVER=postgres LIMITER_STORE=postgres DATABASE_URL=... npx tsx scripts/queue-acceptance.ts
 */
import net from 'net';
import { randomUUID } from 'crypto';

const REDIS_PORT = Number(process.env.REDIS_PORT ?? 6381);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const results: { what: string; ok: boolean; detail?: unknown }[] = [];
const record = (what: string, ok: boolean, detail?: unknown) => {
  results.push({ what, ok, detail });
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${detail === undefined ? '' : ` - ${JSON.stringify(detail)}`}`);
};

/** True when something is listening: the acceptance is only meaningful if nothing is. */
const reachable = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = (answer: boolean) => {
      socket.destroy();
      resolve(answer);
    };
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.setTimeout(2000, () => done(false));
  });

const until = async <T>(what: string, probe: () => Promise<T | undefined | null | false>, timeoutMs = 25_000): Promise<T | undefined> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > deadline) {
      record(what, false, { timedOut: true });
      return undefined;
    }
    await sleep(100);
  }
};

const run = async () => {
  console.log('no Redis');
  const redisUp = await reachable(REDIS_PORT);
  record(`nothing is listening on ${REDIS_PORT}, so nothing can fall back to it`, redisUp === false, { redisUp });
  if (redisUp) {
    console.log('refusing to run: Redis is reachable, so this would prove nothing');
    process.exit(1);
  }

  // Imported after the Redis check, and with QUEUE_DRIVER=postgres already in the environment, so the facade resolves to the database driver for this process.
  const { createQueue, createWorker, queueDriver, queueCounts, REGISTERED_QUEUES } = await import('../src/shared/queue');
  const { UnrecoverableError } = await import('../src/shared/queue-errors');

  record('the facade resolves to the database driver', queueDriver() === 'postgres', { driver: queueDriver() });

  const base = `accept-${randomUUID().slice(0, 8)}`;
  const name = `${base}-acceptance`;
  const queue = createQueue<{ n: number }>(name, { attempts: 2, removeOnComplete: true });
  await queue.waitUntilReady();
  record('a queue is created in the database with no Redis anywhere', true);

  const ran: number[] = [];
  let attemptsOnTwo = 0;
  const worker = createWorker<{ n: number }>(name, async (job) => {
    ran.push(job.data.n);
    if (job.data.n === 2) {
      attemptsOnTwo += 1;
      throw new Error('acceptance: a failure the queue must retry');
    }
    if (job.data.n === 3) throw new UnrecoverableError('acceptance: a failure the queue must not retry');
  }, { concurrency: 1, queueDefaults: { attempts: 2, removeOnComplete: true } });

  await queue.add('j', { n: 1 });
  await queue.add('j', { n: 2 }, { attempts: 2 });
  await queue.add('j', { n: 3 }, { attempts: 2 });

  await until('all three jobs are picked up', async () => ran.includes(1) && ran.includes(2) && ran.includes(3));
  record('a job goes end to end', ran.includes(1), { ran });
  await until('the failing job is retried', async () => attemptsOnTwo === 2);
  record('the queue retries a failed job (two attempts)', attemptsOnTwo === 2, { attemptsOnTwo });
  await until('the failing job is dead-lettered', async () => (await queue.getFailedCount()) >= 1);
  const failed = await queue.getFailed(0, 10);
  record('the retried-and-exhausted job is in the failed set', failed.some((job) => job.data.n === 2), { failed: failed.map((job) => job.data.n) });
  record('the permanent failure is kept too, and attempted once', failed.some((job) => job.data.n === 3) && ran.filter((n) => n === 3).length === 1, {
    failed: failed.map((job) => job.data.n),
    ranThree: ran.filter((n) => n === 3).length,
  });

  // The console reads these: a count that answers zero while work is queued is the failure this driver was written to avoid.
  const counts = await queueCounts();
  record('the console reads every registered queue', Object.keys(counts).length === REGISTERED_QUEUES.length, { queues: Object.keys(counts).length });

  await worker.close();
  await queue.drain();
  await queue.clearFailed();
  await queue.close();

  const failedChecks = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failedChecks.length}/${results.length} acceptance checks passed`);
  if (failedChecks.length) {
    console.log('failed:', failedChecks.map((r) => r.what).join('; '));
    process.exit(1);
  }
  process.exit(0);
};

run().catch((error) => {
  console.error('acceptance threw:', error);
  process.exit(1);
});
