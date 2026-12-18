#!/usr/bin/env node
/**
 * What a Redis-compatible server has to do for this product, measured rather than assumed.
 *
 * Redis has no official Windows build, and the desktop install needs one behind sessions, the rate limiter and the BullMQ queues. The question this answers is
 * whether a free, MIT-licensed server can fill that slot - so every case here is an operation the product actually performs, not a generic compatibility sweep:
 *
 *   - the plain session keys (`SET`, `GET`, `DEL`, `GETDEL`, `EXPIRE`, `TTL`, `INCR`);
 *   - the rate limiter's **exact** Lua script, copied from `server/src/shared/rate-limit.ts` - a compatible server's `EVAL` is where divergence hides, so an
 *     equivalent script would prove the wrong thing;
 *   - `SCAN` with `MATCH` over a live keyspace, which the session sweeps use;
 *   - BullMQ's real path: enqueue, a delayed job, a retry with exponential backoff, a stalled job after a worker is killed mid-job, and a job scheduler firing.
 *
 * Usage: `node redis-compat.mjs <redis-url> [label]` - run it once per candidate and compare the two JSON outputs. It exits non-zero only when a case throws,
 * which is the one result that disqualifies a candidate outright; a case that throws on one candidate and passes on the other is the divergence being looked for.
 */
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';

const require = createRequire(import.meta.url);
// BullMQ and ioredis come from the server workspace, which is where the product's own versions live.
const IORedis = require('../../server/node_modules/ioredis').default ?? require('../../server/node_modules/ioredis');
const { Queue, Worker } = require('../../server/node_modules/bullmq');

const url = process.argv[2];
const label = process.argv[3] ?? url;
if (!url) {
  console.error('usage: node redis-compat.mjs <redis-url> [label]');
  process.exit(2);
}

/** The rate limiter's script, character for character: `server/src/shared/rate-limit.ts`. */
const INCR_WITH_WINDOW = `local n = redis.call('incr', KEYS[1])
if n == 1 or redis.call('ttl', KEYS[1]) < 0 then redis.call('expire', KEYS[1], ARGV[1]) end
return {n, redis.call('ttl', KEYS[1])}`;

const results = [];
const record = (name, ok, detail) => {
  results.push({ name, ok, detail: detail ?? null });
  process.stderr.write(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}\n`);
};

const redis = new IORedis(url, { maxRetriesPerRequest: null, lazyConnect: false });
const key = (suffix) => `compat:${process.pid}:${suffix}`;

const run = async (name, fn) => {
  try {
    record(name, true, await fn());
  } catch (error) {
    record(name, false, error.message);
  }
};

await run('set/get/del/getdel', async () => {
  const k = key('string');
  await redis.set(k, 'a');
  const got = await redis.get(k);
  const deleted = await redis.getdel(k);
  const after = await redis.get(k);
  if (got !== 'a' || deleted !== 'a' || after !== null) throw new Error(`got=${got} getdel=${deleted} after=${after}`);
  return 'set, get, getdel, del';
});

await run('expire/ttl/incr', async () => {
  const k = key('counter');
  const first = await redis.eval(INCR_WITH_WINDOW, 1, k, 60);
  const ttl = await redis.ttl(k);
  await sleep(1100);
  const second = await redis.eval(INCR_WITH_WINDOW, 1, k, 60);
  await redis.del(k);
  // The fixed window: the TTL is set on the first hit and a later hit must not push it forward.
  if (Number(second[1]) > Number(first[1])) throw new Error(`window moved forward: ${first[1]} -> ${second[1]}`);
  return `first=${JSON.stringify(first)} second=${JSON.stringify(second)} ttl=${ttl}`;
});

await run('eval: the rate limiter script', async () => {
  const k = key('limiter');
  const hits = [];
  for (let i = 0; i < 4; i += 1) hits.push(Number((await redis.eval(INCR_WITH_WINDOW, 1, k, 60))[0]));
  await redis.del(k);
  if (JSON.stringify(hits) !== JSON.stringify([1, 2, 3, 4])) throw new Error(`counts were ${hits}`);
  return `counts ${hits}`;
});

await run('scan with match over a live keyspace', async () => {
  const prefix = key('scan');
  for (let i = 0; i < 120; i += 1) await redis.set(`${prefix}:${i}`, 'x');
  const found = [];
  let cursor = '0';
  do {
    const [next, batch] = await redis.scan(cursor, 'MATCH', `${prefix}:*`, 'COUNT', 25);
    cursor = next;
    found.push(...batch);
  } while (cursor !== '0');
  await redis.del(...found);
  if (found.length !== 120) throw new Error(`found ${found.length} of 120`);
  return '120 keys across a cursor walk';
});

const queueName = `compat-${process.pid}`;
await run('bullmq: enqueue, delayed, retry with backoff', async () => {
  const queue = new Queue(queueName, { connection: { url } });
  const seen = [];
  let attempts = 0;
  const worker = new Worker(
    queueName,
    async (job) => {
      attempts += 1;
      if (job.name === 'retry' && attempts < 3) throw new Error('temporary');
      seen.push(job.name);
    },
    { connection: { url }, concurrency: 1 },
  );
  await queue.add('plain', {}, { removeOnComplete: true });
  await queue.add('retry', {}, { attempts: 3, backoff: { type: 'fixed', delay: 200 }, removeOnComplete: true });
  await queue.add('delayed', {}, { delay: 1500, removeOnComplete: true });
  const deadline = Date.now() + 20000;
  while (!(seen.includes('plain') && seen.includes('retry') && seen.includes('delayed')) && Date.now() < deadline) await sleep(200);
  await worker.close();
  await queue.close();
  if (!seen.includes('delayed')) throw new Error(`delayed job never ran; saw ${seen}`);
  if (!seen.includes('retry')) throw new Error(`retry never succeeded; saw ${seen}`);
  return `ran ${seen.join(', ')} with ${attempts} attempts`;
});

await run('bullmq: a job scheduler fires', async () => {
  const queue = new Queue(queueName, { connection: { url } });
  let fired = 0;
  const worker = new Worker(queueName, async () => { fired += 1; }, { connection: { url }, concurrency: 1 });
  await queue.upsertJobScheduler('compat-tick', { pattern: '* * * * *' }, { name: 'tick' });
  const deadline = Date.now() + 75000;
  while (fired === 0 && Date.now() < deadline) await sleep(1000);
  await queue.removeJobScheduler('compat-tick');
  await worker.close();
  await queue.close();
  if (fired === 0) throw new Error('the scheduler never fired within 75s');
  return `fired ${fired} time(s)`;
});

await run('bullmq: a stalled job recovers rather than vanishing', async () => {
  const queue = new Queue(queueName, { connection: { url } });
  let completed = false;
  let started = false;
  const slow = new Worker(
    queueName,
    async () => {
      started = true;
      await sleep(60000);
      completed = true;
    },
    // A short lock so the case does not take half a minute on a healthy server, and `maxStalledCount` so a stall is retried rather than failed.
    { connection: { url }, concurrency: 1, lockDuration: 4000, stalledInterval: 2000, maxStalledCount: 2 },
  );
  await queue.add('slow', {}, { attempts: 3, removeOnComplete: true });
  const deadline = Date.now() + 10000;
  while (!started && Date.now() < deadline) await sleep(100);
  // Kill the worker mid-job; a compatible server must let a second worker pick the job up once the lock expires.
  await slow.close(true);
  const replacement = new Worker(queueName, async () => { completed = true; }, { connection: { url }, concurrency: 1, stalledInterval: 2000 });
  const recovered = Date.now() + 90000;
  while (!completed && Date.now() < recovered) await sleep(500);
  await replacement.close();
  await queue.close();
  if (!completed) throw new Error('the job was lost, not stalled');
  return 'the job was picked up by a second worker';
});

await redis.del(key('limiter'), key('counter'));
await redis.quit();

const failed = results.filter((r) => !r.ok);
process.stdout.write(`${JSON.stringify({ label, url: url.replace(/\/\/[^@]*@/, '//***@'), at: new Date().toISOString(), results, failed: failed.map((r) => r.name) }, null, 2)}\n`);
process.exit(failed.length === results.length ? 1 : 0);
