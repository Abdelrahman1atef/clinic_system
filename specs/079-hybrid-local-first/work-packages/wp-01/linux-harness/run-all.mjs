/**
 * The Linux driver for the WP-01 cases that were executed by hand on 2026-12-16.
 *
 * Run order is the order in the manual run and it matters: POC-001 to POC-004 leave the owner's token and the patient id,
 * POC-005 to POC-007 leave the checked-in visit and the encounter, and the invoice cases spend what the encounter cases
 * created. Like the PowerShell runner, it stops at the first failing case: a failure is the thing a person has to read
 * first, and continuing past it would build the rest of the run on a state that is already wrong.
 *
 * Exit status, the same contract as `wp01.ps1 -Action run`: 0 when every case passed, 2 when a case is partial and none
 * failed, 1 when a case failed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { BASE, RUN_DIR, call, sleep, writeCase } from './lib.mjs';

const ORDER = [
  ['./cases-a.mjs', 'POC-001 to POC-004'],
  ['./cases-b.mjs', 'POC-005 to POC-007'],
  ['./cases-d.mjs', 'POC-008'],
  ['./cases-e.mjs', 'POC-009'],
  ['./cases-c.mjs', 'POC-010 and POC-011'],
];

/**
 * Stops the API, waits for it to stop answering, starts it again and waits for readiness. Both commands come from the
 * environment because only the job knows how it started the process; with neither set, the restart half is not run and
 * POC-014 says so instead of pretending.
 */
async function restartApi() {
  const stopCommand = process.env.API_STOP_CMD ?? null;
  const startCommand = process.env.API_START_CMD ?? null;
  if (!stopCommand || !startCommand) {
    return { ok: false, reason: 'API_STOP_CMD and API_START_CMD are not both set, so the restart half was not run' };
  }
  const runShell = (command) => execSync(command, { shell: '/bin/sh', stdio: 'inherit', timeout: 120000 });
  try {
    runShell(stopCommand);
  } catch (err) {
    return { ok: false, reason: `the stop command failed: ${err.message}` };
  }
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      await call('GET', '/health/live', { timeoutMs: 1500 });
    } catch {
      break;
    }
    await sleep(1000);
  }
  try {
    runShell(startCommand);
  } catch (err) {
    return { ok: false, reason: `the start command failed: ${err.message}` };
  }
  const ready = await import('./lib.mjs').then((lib) => lib.waitForReady(120000));
  return ready.ok ? { ok: true, reason: 'the API was stopped and started again' } : { ok: false, reason: `the API never reported ready after the restart (last status ${ready.status})` };
}

function writeSummary(results, stopped) {
  const lines = [
    '# WP-01 Linux harness',
    '',
    `Run directory: \`${RUN_DIR}\``,
    `API: ${BASE}`,
    '',
    '| Case | Status | Note |',
    '| --- | --- | --- |',
    ...results.map((r) => `| ${r.case} | ${r.status} | ${(r.note ?? '').replace(/\|/g, '/')} |`),
    '',
    stopped ? `The run stopped at ${stopped.case}: a failure is read first.` : 'No case failed.',
    '',
    'A `partial` case has a half that passed and a half that was not run; its `parts` say which is which. It is not a pass.',
    '',
  ];
  fs.writeFileSync(path.join(RUN_DIR, 'summary.md'), lines.join('\n'));
}

async function main() {
  if (process.argv.includes('--list')) {
    for (const [module, label] of ORDER) console.log(module, label);
    console.log('./audit.mjs POC-014');
    console.log('./cases-f.mjs POC-015');
    return 0;
  }

  fs.mkdirSync(RUN_DIR, { recursive: true });
  console.log(`WP-01 Linux harness: API ${BASE}, evidence in ${RUN_DIR}`);
  const health = await call('GET', '/health/ready', { timeoutMs: 5000 }).catch((err) => ({ status: 0, text: String(err) }));
  if (health.status !== 200) {
    console.error(`the API at ${BASE} is not ready (GET /health/ready answered ${health.status}); nothing was run`);
    return 1;
  }

  const results = [];
  let stopped = null;
  for (const [module, label] of ORDER) {
    console.log(`-- ${label}`);
    const run = (await import(module)).default;
    for (const result of await run()) {
      const written = writeCase(result);
      results.push(written);
      if (written.status === 'fail') {
        stopped = written;
        break;
      }
    }
    if (stopped) break;
  }

  if (!stopped) {
    console.log('-- POC-014');
    const audit = (await import('./audit.mjs')).default;
    const written = writeCase(await audit({ restart: restartApi }));
    results.push(written);
    if (written.status === 'fail') stopped = written;
  }

  if (!stopped) {
    console.log('-- POC-015');
    const last = (await import('./cases-f.mjs')).default;
    for (const result of await last()) {
      const written = writeCase(result);
      results.push(written);
      if (written.status === 'fail') {
        stopped = written;
        break;
      }
    }
  }

  writeSummary(results, stopped);
  const failed = results.filter((r) => r.status === 'fail').length;
  const partial = results.filter((r) => r.status === 'partial').length;
  console.log(
    `${results.length} case(s): ${results.filter((r) => r.status === 'pass').length} pass, ${partial} partial, ${failed} fail. ` +
      `Evidence: ${RUN_DIR}`,
  );
  if (failed) return 1;
  if (partial) return 2;
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    console.error(`the harness stopped on an error that is not a case result: ${err?.stack ?? err}`);
    process.exitCode = 1;
  });
