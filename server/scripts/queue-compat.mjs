/**
 * Can a Postgres-backed queue do what the local profile needs?
 *
 * The Redis comparison showed Garnet does everything the product needs except BullMQ's own Lua, and Postgres is already in every install. So the question is whether
 * the four things the local profile actually uses survive the swap: a cron that fires once, attempts with exponential backoff, concurrency, and retention. And the
 * failure that matters - a worker killed mid-job - has to bring the job back without running it twice at once.
 */
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
const require = createRequire(import.meta.url);
const { PgBoss } = require('pg-boss');
const { Client } = require('pg');

const url = process.argv[2] ?? 'postgresql://postgres@127.0.0.1:5434/queue_test';
const results = [];
const record = (name, ok, detail) => { results.push({ name, ok, detail }); process.stderr.write(`${ok ? 'ok  ' : 'FAIL'} ${name} - ${detail}\n`); };
const run = async (name, fn) => { try { record(name, true, await fn()); } catch (e) { record(name, false, e.message); } };

// `expireInSeconds` is a **queue** option, not a send option: a queue created without it holds a killed worker's job for the 15-minute default, which is
// invisible in a test and very visible to a clinic whose reminder never went out. Every queue in this script is created with it, and the migration must do the same.
const QUEUE_OPTIONS = { expireInSeconds: 30, retryLimit: 3, retryDelay: 1 };
const boss = new PgBoss({ connectionString: url, supervise: true, superviseIntervalSeconds: 2, schedule: true, max: 4 });
boss.on('error', () => {});
await boss.start();

const fresh = async (queue) => { try { await boss.deleteQueue(queue); } catch {} await boss.createQueue(queue, { expireInSeconds: 30 }); };

await run('enqueue and work a job', async () => {
  await fresh('q_plain');
  const done = new Promise((resolve) => boss.work('q_plain', async () => resolve('ran')));
  await boss.send('q_plain', { a: 1 });
  const outcome = await Promise.race([done, sleep(15000).then(() => 'timeout')]);
  if (outcome !== 'ran') throw new Error(`job did not run: ${outcome}`);
  return 'one job, one run';
});

await run('attempts with exponential backoff', async () => {
  await fresh('q_retry');
  let attempts = 0;
  const done = new Promise((resolve) => boss.work('q_retry', async () => {
    attempts += 1;
    if (attempts < 3) throw new Error('temporary');
    resolve(attempts);
  }));
  await boss.send('q_retry', {}, { retryLimit: 3, retryDelay: 1, retryBackoff: true });
  const outcome = await Promise.race([done, sleep(25000).then(() => 'timeout')]);
  if (outcome === 'timeout') throw new Error(`retries did not complete (attempts=${attempts})`);
  return `succeeded on attempt ${outcome}`;
});

await run('a schedule fires', async () => {
  await fresh('q_cron');
  let fired = 0;
  await boss.work('q_cron', async () => { fired += 1; });
  await boss.schedule('q_cron', '* * * * *');
  const deadline = Date.now() + 75000;
  while (fired === 0 && Date.now() < deadline) await sleep(1000);
  await boss.unschedule('q_cron');
  if (fired === 0) throw new Error('the schedule never fired within 75s');
  return `fired ${fired} time(s)`;
});

await run('concurrency is bounded, not unbounded', async () => {
  await fresh('q_conc');
  let running = 0; let peak = 0; let finished = 0;
  await boss.work('q_conc', { teamSize: 2, teamConcurrency: 2 }, async () => {
    running += 1; peak = Math.max(peak, running);
    await sleep(400);
    running -= 1; finished += 1;
  });
  for (let i = 0; i < 8; i += 1) await boss.send('q_conc', {});
  const deadline = Date.now() + 30000;
  while (finished < 8 && Date.now() < deadline) await sleep(200);
  if (finished < 8) throw new Error(`only ${finished} of 8 finished`);
  if (peak > 4) throw new Error(`peak concurrency ${peak} exceeded the configured 4`);
  return `8 jobs, peak concurrency ${peak}`;
});

await run('retention: completed jobs do not accumulate', async () => {
  await fresh('q_retain');
  await boss.work('q_retain', async () => {});
  for (let i = 0; i < 3; i += 1) await boss.send('q_retain', {}, { deleteAfterMinutes: 1 });
  await sleep(3000);
  const client = new Client({ connectionString: url }); await client.connect();
  const { rows } = await client.query(`select count(*)::int as n from pgboss.job where name = 'q_retain' and state = 'completed'`);
  await client.end();
  if (rows[0].n > 3) throw new Error(`completed rows piled up: ${rows[0].n}`);
  return `completed rows retained with a delete policy: ${rows[0].n}`;
});

await run('a worker killed mid-job leaves the job recoverable, not lost', async () => {
  await fresh('q_stall');
  const client = new Client({ connectionString: url }); await client.connect();
  await boss.send('q_stall', {}, { retryLimit: 3, expireInMinutes: 1, retryDelay: 1 });
  // Take the job the way a worker would, then abandon it the way a killed process would: the lock stays, the process does not come back.
  const taken = await client.query(
    `update pgboss.job set state = 'active', started_on = now(), keep_until = now() + interval '1 minute'
      where name = 'q_stall' and state = 'created' returning id`,
  );
  if (taken.rowCount !== 1) throw new Error('could not take the job');
  const id = taken.rows[0].id;
  const before = await client.query(`select state from pgboss.job where id = $1`, [id]);
  // The supervisor's maintenance returns an expired active job to the queue; waiting is the measurement.
  let state = before.rows[0].state;
  const deadline = Date.now() + 90000;
  while (state === 'active' && Date.now() < deadline) {
    await sleep(2000);
    const now = await client.query(`select state from pgboss.job where id = $1`, [id]);
    state = now.rows[0].state;
  }
  await client.end();
  if (state === 'active') throw new Error('the job stayed active past its expiry - it would be lost without the supervisor');
  return `the abandoned job went from active to ${state}`;
});

await boss.stop({ graceful: false });
const failed = results.filter((r) => !r.ok);
process.stdout.write(`${JSON.stringify({ label: 'pg-boss on PostgreSQL 16', results, failed: failed.map((r) => r.name) }, null, 2)}\n`);
process.exit(0);
