/**
 * Can a Postgres-backed queue do what the local profile needs?
 *
 * The Redis comparison showed Garnet does everything the product needs except BullMQ's own Lua, and Postgres is already in every install. So the question is whether
 * the five things the local profile actually uses survive the swap: a job that runs, attempts with exponential backoff, a cron that fires, bounded concurrency and
 * retention. And the failure that matters - a worker killed mid-job - has to bring the job back without running it twice at once.
 *
 * Every case runs against a real server and reads the answer out of the database the queue keeps, not out of the library's return values: what the library says it
 * stored and what a restarted process would find are two different facts, and only the second one is the product's.
 *
 * Usage: node scripts/queue-compat.mjs <connection-string> [label] [--only=plain,retry,...]
 */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { PgBoss } = require('pg-boss');
const { Client } = require('pg');

const url = process.argv[2];
const label = process.argv[3] ?? 'postgres';
// `--only=kill,twice` re-runs named cases. CI runs the file with no filter; this exists so one case can be re-measured after a fix without waiting out the
// minute-long cron and the half-minute expiry that run before it.
const onlyArg = process.argv.find((argument) => argument.startsWith('--only='));
const only = onlyArg ? new Set(onlyArg.slice('--only='.length).split(',')) : null;
const childMode = process.argv.includes('--child');
if (!url) {
  process.stderr.write('usage: node scripts/queue-compat.mjs <connection-string> [label] [--only=plain,retry,...]\n');
  process.exit(2);
}

const db = async (statement, values = []) => {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await client.query(statement, values);
  } finally {
    await client.end();
  }
};

// The child is this same file, spawned by the parent and killed mid-job. It is a separate process because a job that dies with its process is the whole question:
// the parent cannot fake it by abandoning a row, which would only measure the row.
if (childMode) {
  const queue = process.argv[4];
  const boss = new PgBoss({ connectionString: url, supervise: false, schedule: false });
  boss.on('error', () => {});
  await boss.start();
  await boss.work(queue, async () => {
    process.stdout.write('took the job\n');
    await new Promise(() => {}); // never returns: this is the worker the parent kills
  });
  await sleep(120000);
  await boss.stop({ graceful: false });
  // The child ends on its own exit code: the summary below belongs to the parent, and `failed` is not declared yet on this path.
  process.exit(0);
}

const results = [];
const record = (name, ok, detail) => {
  results.push({ name, ok, detail });
  process.stderr.write(`${ok ? 'ok  ' : 'FAIL'} ${name} - ${detail}\n`);
};
const run = async (key, name, fn) => {
  if (only && !only.has(key)) return;
  try {
    record(name, true, await fn());
  } catch (error) {
    record(name, false, error.message);
  }
};

// The version this ran on, read from the server instead of typed by the caller. The CI label used to say "postgres 15" while the service beside it was 16,
// and the label went into the JSON artifact - a record that states a version nobody measured is worse than a record that states none, because it is read
// as evidence. The label stays as prose; the version is this.
const versionRow = await db(`select current_setting('server_version') as server_version`);
const serverVersion = versionRow.rows[0].server_version;
process.stderr.write(`server ${serverVersion}\n`);

const boss = new PgBoss({ connectionString: url, supervise: true, superviseIntervalSeconds: 2, schedule: true, max: 10 });
boss.on('error', () => {});
await boss.start();

// `expireInSeconds` is a **queue** option, not a send option: a queue created without it holds a killed worker's job for the 15-minute default, which is invisible
// in a test and very visible to a clinic whose reminder never went out. Every queue in this script is created with it, and the migration must do the same.
const EXPIRY_SECONDS = 30;
const fresh = async (queue) => {
  try {
    await boss.deleteQueue(queue);
  } catch {}
  await boss.createQueue(queue, { expireInSeconds: EXPIRY_SECONDS, retryLimit: 3, retryDelay: 1 });
};

await run('plain', 'enqueue and work a job', async () => {
  await fresh('q_plain');
  const done = new Promise((resolve) => boss.work('q_plain', async () => resolve('ran')));
  await boss.send('q_plain', { a: 1 });
  const outcome = await Promise.race([done, sleep(15000).then(() => 'timeout')]);
  if (outcome !== 'ran') throw new Error(`job did not run: ${outcome}`);
  return 'one job, one run';
});

await run('retry', 'attempts with exponential backoff', async () => {
  await fresh('q_retry');
  let attempts = 0;
  const done = new Promise((resolve) =>
    boss.work('q_retry', async () => {
      attempts += 1;
      if (attempts < 3) throw new Error('temporary');
      resolve(attempts);
    }),
  );
  await boss.send('q_retry', {}, { retryLimit: 3, retryDelay: 1, retryBackoff: true });
  const outcome = await Promise.race([done, sleep(30000).then(() => 'timeout')]);
  if (outcome === 'timeout') throw new Error(`retries did not complete (attempts=${attempts})`);
  return `succeeded on attempt ${outcome}`;
});

await run('cron', 'a schedule fires', async () => {
  await fresh('q_cron');
  let fired = 0;
  await boss.work('q_cron', async () => {
    fired += 1;
  });
  await boss.schedule('q_cron', '* * * * *');
  const deadline = Date.now() + 90000;
  while (fired === 0 && Date.now() < deadline) await sleep(1000);
  await boss.unschedule('q_cron');
  if (fired === 0) throw new Error('the schedule never fired within 90s');
  return `fired ${fired} time(s)`;
});

await run('concurrency', 'concurrency uses the configured number, and does not exceed it', async () => {
  await fresh('q_conc');
  let running = 0;
  let peak = 0;
  let finished = 0;
  // `localConcurrency` is the option that spawns workers. `teamSize` and `teamConcurrency` from pg-boss 9 are gone in 12 and are ignored **without an error**, so a
  // worker configured with them processes one job at a time and looks healthy. That is why this case asserts a floor as well as a ceiling: an upper bound alone is
  // satisfied by a queue that runs everything serially, which is exactly the failure it is meant to catch.
  await boss.work('q_conc', { localConcurrency: 4 }, async () => {
    running += 1;
    peak = Math.max(peak, running);
    await sleep(600);
    running -= 1;
    finished += 1;
  });
  for (let index = 0; index < 8; index += 1) await boss.send('q_conc', {});
  const deadline = Date.now() + 60000;
  while (finished < 8 && Date.now() < deadline) await sleep(100);
  if (finished < 8) throw new Error(`only ${finished} of 8 finished`);
  if (peak > 4) throw new Error(`peak concurrency ${peak} exceeded the configured 4`);
  if (peak < 2) throw new Error(`peak concurrency ${peak}: the configured 4 was never used, so the option was ignored and the queue ran serially`);
  return `8 jobs, peak concurrency ${peak} of the configured 4`;
});

await run('retention', 'retention: every completed job carries the delete deadline it was sent with', async () => {
  await fresh('q_retain');
  await boss.work('q_retain', async () => {});
  // `deleteAfterSeconds`, not `deleteAfterMinutes`: the latter does not exist in pg-boss 12 and is ignored without an error, which is how the first version of
  // this case "passed" with every row carrying the seven-day default. The assertion below is what caught it.
  for (let index = 0; index < 3; index += 1) await boss.send('q_retain', {}, { deleteAfterSeconds: 60 });
  // Wait for all three to finish rather than sleeping a fixed time: a poll interval slower than the sleep would leave one row and look like a retention failure.
  // The count is named, not bounded - an upper bound is satisfied by a queue where nothing ever completes.
  let completed = 0;
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const counted = await db(`select count(*)::int as n from pgboss.job where name = 'q_retain' and state = 'completed'`);
    completed = counted.rows[0].n;
    if (completed === 3) break;
    await sleep(500);
  }
  if (completed !== 3) throw new Error(`expected 3 completed jobs, found ${completed}`);
  // And the deadline each one carries, in seconds, is the one it was sent with. That value is what decides whether a clinic's database grows for a year; the
  // deletion itself is pg-boss's maintenance tick, which the killed-worker case already shows running.
  const { rows } = await db(
    `select distinct deletion_seconds from pgboss.job where name = 'q_retain' and state = 'completed' order by 1`,
  );
  const deadlines = rows.map((row) => row.deletion_seconds);
  if (deadlines.length !== 1 || deadlines[0] !== 60) {
    throw new Error(`completed rows carry deletion deadlines ${JSON.stringify(deadlines)}, expected exactly [60]`);
  }
  return '3 jobs completed, each carrying the 60s delete deadline it was sent with';
});

await run('expiry', 'the expiry is set on the queue, and a queue without it gets the 15-minute default', async () => {
  await fresh('q_expiry_set');
  try {
    await boss.deleteQueue('q_expiry_unset');
  } catch {}
  await boss.createQueue('q_expiry_unset');
  const { rows } = await db(`select name, expire_seconds from pgboss.queue where name = any($1::text[])`, [
    ['q_expiry_set', 'q_expiry_unset'],
  ]);
  const stored = Object.fromEntries(rows.map((row) => [row.name, row.expire_seconds]));
  if (stored.q_expiry_set !== EXPIRY_SECONDS) {
    throw new Error(`a queue created with expireInSeconds ${EXPIRY_SECONDS} stores ${stored.q_expiry_set}`);
  }
  if (stored.q_expiry_unset !== 900) {
    throw new Error(`a queue created without an expiry stores ${stored.q_expiry_unset}, expected the 900s default`);
  }
  return `per-queue ${stored.q_expiry_set}s when set, ${stored.q_expiry_unset}s when not`;
});

// The two cases below need a worker in another process. Both read `state` out of the table, because the point is what a restarted process finds.
const startChild = async (queue) => {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), url, label, queue, '--child'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let took = false;
  child.stdout.on('data', (chunk) => {
    if (String(chunk).includes('took the job')) took = true;
  });
  const deadline = Date.now() + 45000;
  while (!took && Date.now() < deadline) await sleep(200);
  if (!took) {
    child.kill('SIGKILL');
    throw new Error('the worker never took the job');
  }
  return child;
};

await run('kill', "a worker killed mid-job brings the job back, it is not lost", async () => {
  await fresh('q_kill');
  await boss.send('q_kill', {});
  const { rows } = await db(`select id from pgboss.job where name = 'q_kill' and state = 'created'`);
  if (rows.length !== 1) throw new Error(`expected one queued job, found ${rows.length}`);
  const id = rows[0].id;
  const child = await startChild('q_kill');
  const held = await db(`select state from pgboss.job where id = $1`, [id]);
  if (held.rows[0].state !== 'active') throw new Error(`the worker holds the job but its state is ${held.rows[0].state}`);
  child.kill('SIGKILL');
  let state = 'active';
  const deadline = Date.now() + 120000;
  while (state === 'active' && Date.now() < deadline) {
    await sleep(2000);
    const now = await db(`select state from pgboss.job where id = $1`, [id]);
    state = now.rows[0].state;
  }
  if (state === 'active') throw new Error('the job stayed active past its expiry - a killed worker would lose it');
  return `SIGKILLed worker: active -> ${state}`;
});

await run('twice', 'an active job cannot be claimed by a second worker', async () => {
  // A control first: the same claim against a queue nobody holds must take the job, or the case below would pass on a claim path that never worked at all.
  await fresh('q_claim_control');
  await boss.send('q_claim_control', {});
  const control = await boss.fetch('q_claim_control');
  if (control.length !== 1) throw new Error(`the claim took ${control.length} jobs from an unheld queue, so it is not exercising the claim path`);
  await boss.complete('q_claim_control', control[0].id);

  await fresh('q_twice');
  await boss.send('q_twice', {});
  const { rows } = await db(`select id from pgboss.job where name = 'q_twice' and state = 'created'`);
  if (rows.length !== 1) throw new Error(`expected one queued job, found ${rows.length}`);
  const id = rows[0].id;
  const child = await startChild('q_twice');
  // `fetch` is the library's own claim, not SQL written here: it asks pg-boss whether a second worker can take this job while the child holds it.
  const claimed = await boss.fetch('q_twice');
  child.kill('SIGKILL');
  if (claimed.length !== 0) throw new Error(`a second worker claimed ${claimed.length} job(s) that were already active - it would run twice`);
  const still = await db(`select state from pgboss.job where id = $1`, [id]);
  return `the claim returned nothing while the job was ${still.rows[0].state}`;
});

await boss.stop({ graceful: false });
const failed = results.filter((result) => !result.ok);
process.stdout.write(
  `${JSON.stringify({ label, serverVersion, queue: 'pg-boss on PostgreSQL', results, failed: failed.map((result) => result.name) }, null, 2)}\n`,
);
// Non-zero when a case failed: unlike the Redis comparison, where divergence is the measurement, here a failed case means the swap does not carry the product.
process.exit(failed.length === 0 ? 0 : 1);
