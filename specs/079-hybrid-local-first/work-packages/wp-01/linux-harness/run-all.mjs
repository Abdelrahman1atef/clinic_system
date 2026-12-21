/**
 * The Linux driver for the WP-01 cases that were executed by hand on 2026-12-16.
 *
 * Run order is the order in the manual run and it matters: POC-001 to POC-004 leave the owner's token and the patient id,
 * POC-005 to POC-007 leave the checked-in visit and the encounter, and the invoice cases spend what the encounter cases
 * created.
 *
 * It does **not** stop at the first failing case, which is where it differs from `wp01.ps1`. A case that fails is
 * recorded and the run carries on, so one bad assertion cannot hide every case behind it; a case whose prerequisites are
 * missing is written as `skipped` rather than guessed at, and a case that throws keeps the results built before it. The
 * exit status is still honest - any `fail`, `inconclusive` or `skipped` is a non-zero exit - so a run that reports the
 * whole shape still fails when part of it did.
 *
 * Every id in the runner's own case order gets a result file. The ten this harness does not cover are written as
 * `not_implemented`, which is the runner's convention for a case with no implementation (`wp01.ps1` writes exactly that
 * when `cases/POC-0NN.ps1` does not exist), so a Windows run and a Linux run join row by row instead of needing a rule
 * about missing files.
 *
 * Exit status, the same contract as `wp01.ps1 -Action run`: 0 when every covered case passed, 2 when a covered case is
 * partial and none failed, 1 when one failed. A `not_implemented` case is not a failure here; the job's status reader
 * decides what the run is worth.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BASE, PRODUCED, RUN_DIR, call, caseResult, sleep, waitForReady, writeCase } from './lib.mjs';

/** The runner's case order, all twenty-three ids. */
const CASE_ORDER = [
  'POC-001', 'POC-002', 'POC-003', 'POC-004', 'POC-005', 'POC-006', 'POC-007', 'POC-008', 'POC-009', 'POC-010',
  'POC-011', 'POC-012', 'POC-013', 'POC-014', 'POC-015', 'POC-016', 'POC-017', 'POC-018', 'POC-019', 'POC-020',
  'POC-021', 'POC-022', 'POC-023',
];

/** The thirteen this harness runs. Everything else in CASE_ORDER is written as not_implemented. */
const COVERED = new Set([
  'POC-001', 'POC-002', 'POC-003', 'POC-004', 'POC-005', 'POC-006', 'POC-007', 'POC-008', 'POC-009', 'POC-010',
  'POC-011', 'POC-014', 'POC-015',
]);

/**
 * Where the PowerShell side has each case this harness does not run. POC-016 has no `cases/POC-016.ps1`: it is its own
 * entry point, `wp016.ps1`, and the functional runner reports it not_implemented. Every path here is checked by the
 * parity test in `server/tests/architecture/wp01-harness-parity.test.ts`, so a note cannot point at a file that is not
 * there.
 */
const UNPORTED = {
  'POC-012': 'runner/cases/POC-012.ps1',
  'POC-013': 'runner/cases/POC-013.ps1',
  'POC-016': 'runner/wp016.ps1',
  'POC-017': 'runner/cases/POC-017.ps1',
  'POC-018': 'runner/cases/POC-018.ps1',
  'POC-019': 'runner/cases/POC-019.ps1',
  'POC-020': 'runner/cases/POC-020.ps1',
  'POC-021': 'runner/cases/POC-021.ps1',
  'POC-022': 'runner/cases/POC-022.ps1',
  'POC-023': 'runner/cases/POC-023.ps1',
};

/** What the Windows side says about the two ids where the two runs do not disagree by accident. */
const UNPORTED_NOTE = {
  'POC-016': 'the Windows side is that entry point and reports not_implemented too, so both runs agree on this id',
  'POC-017': 'the Windows side runs the offline rows there and reports partial, because the boundary half needs the owner machine',
};

const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * The runner's own case order, read from `wp01.ps1` at start-up. Two edited lists can agree with each other while both
 * disagree with the Windows run, which is the shape mismatch this harness exists to remove, so the run refuses to start
 * rather than write evidence that cannot be joined.
 */
function runnerCaseOrder() {
  const runnerFile = path.join(HERE, '..', 'runner', 'wp01.ps1');
  let source;
  try {
    source = fs.readFileSync(runnerFile, 'utf8');
  } catch (err) {
    throw new Error(`cannot read ${runnerFile}, so the Linux case order cannot be checked against the runner: ${err.message}`);
  }
  const start = source.indexOf('$script:CaseOrder = @(');
  if (start < 0) {
    throw new Error('runner/wp01.ps1 no longer declares $script:CaseOrder, so the Linux case order cannot be checked against it');
  }
  const block = source.slice(start, source.indexOf(')', start));
  return block.match(/POC-\d{3}/g) ?? [];
}

const ORDER = [
  { module: './cases-a.mjs', label: 'POC-001 to POC-004', ids: ['POC-001', 'POC-002', 'POC-003', 'POC-004'] },
  { module: './cases-b.mjs', label: 'POC-005 to POC-007', ids: ['POC-005', 'POC-006', 'POC-007'] },
  { module: './cases-d.mjs', label: 'POC-008', ids: ['POC-008'] },
  { module: './cases-e.mjs', label: 'POC-009', ids: ['POC-009'] },
  { module: './cases-c.mjs', label: 'POC-010 and POC-011', ids: ['POC-010', 'POC-011'] },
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
      await call('GET', '/health', { timeoutMs: 1500 });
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
  const ready = await waitForReady(120000);
  return ready.ok
    ? { ok: true, reason: 'the API was stopped and started again' }
    : { ok: false, reason: `the API never reported ready after the restart (last status ${ready.status})` };
}

function writeSummary(byId) {
  const covered = CASE_ORDER.filter((id) => COVERED.has(id));
  const skipped = covered.filter((id) => byId.get(id)?.status === 'skipped');
  const broken = covered.filter((id) => ['fail', 'inconclusive'].includes(byId.get(id)?.status));
  const failures = [
    ...(skipped.length
      ? ['## Did not run', '', `- ${skipped.join(', ')} - skipped, so nothing about them was checked either way.`, '']
      : []),
    ...(broken.length
      ? [
        '## What did not pass',
        '',
        ...broken.map((id) => {
          const result = byId.get(id);
          const first = (result.assertions ?? []).find((a) => a.ok === false);
          const detail = first
            ? `${first.name}: expected ${JSON.stringify(first.expected)}, got ${JSON.stringify(first.actual)}`
            : (result.note ?? '');
          return `- **${id} ${result.status}** - ${detail}`;
        }),
        '',
      ]
      : []),
  ];
  const lines = [
    '# WP-01 Linux harness',
    '',
    `Run directory: \`${RUN_DIR}\``,
    `API: ${BASE}`,
    '',
    '| Case | Status | Note |',
    '| --- | --- | --- |',
    ...CASE_ORDER.filter((id) => byId.has(id)).map((id) => {
      const result = byId.get(id);
      return `| ${result.case} | ${result.status} | ${(result.note ?? '').replace(/\|/g, '/')} |`;
    }),
    '',
    'Every covered case was attempted. This run does not stop at the first failure: one bad assertion would otherwise hide',
    'every case behind it, and the point of the run is the shape of the whole set, not the first thing that broke.',
    '',
    'A `partial` case has a half that passed and a half that was not run; its `parts` say which is which. It is not a pass.',
    'A `not_implemented` case has no Linux implementation; it exists in the PowerShell runner only.',
    'A `skipped` case did not run at all - its prerequisites were not there - so nothing about it was checked either way.',
    '',
    ...failures,
  ];
  fs.writeFileSync(path.join(RUN_DIR, 'summary.md'), lines.join('\n'));
}

async function main() {
  if (process.argv.includes('--list')) {
    for (const { module, label } of ORDER) console.log(module, label);
    console.log('./audit.mjs POC-014');
    console.log('./cases-f.mjs POC-015');
    console.log(`not implemented here: ${CASE_ORDER.filter((id) => !COVERED.has(id)).map((id) => `${id} (${UNPORTED[id]})`).join(', ')}`);
    return 0;
  }

  const runner = runnerCaseOrder();
  if (runner.join(' ') !== CASE_ORDER.join(' ')) {
    // A pure reorder has no missing and no extra id, so the position is named first: a message that only lists membership
    // says "nothing is wrong" about the one difference that is there.
    const position = runner.findIndex((id, index) => CASE_ORDER[index] !== id);
    const missing = runner.filter((id) => !CASE_ORDER.includes(id));
    const extra = CASE_ORDER.filter((id) => !runner.includes(id));
    const detail = [
      `position ${position + 1} is ${CASE_ORDER[position] ?? 'nothing'} here and ${runner[position] ?? 'nothing'} in the runner`,
      missing.length ? `missing here: ${missing.join(' ')}` : null,
      extra.length ? `not in the runner: ${extra.join(' ')}` : null,
    ]
      .filter(Boolean)
      .join('; ');
    console.error(`the driver's case order does not match runner/wp01.ps1: ${detail}; nothing was run`);
    return 1;
  }

  fs.mkdirSync(RUN_DIR, { recursive: true });
  console.log(`WP-01 Linux harness: API ${BASE}, evidence in ${RUN_DIR}`);
  const health = await call('GET', '/health/ready', { timeoutMs: 5000 }).catch((err) => ({ status: 0, text: String(err) }));
  if (health.status !== 200) {
    console.error(`the API at ${BASE} is not ready (GET /health/ready answered ${health.status}); nothing was run`);
    return 1;
  }

  const byId = new Map();
  const record = (result) => {
    const written = writeCase(result);
    byId.set(written.case, written);
    return written;
  };

  // The ten this harness does not cover, written first so the evidence folder always holds all twenty-three ids.
  for (const id of CASE_ORDER) {
    if (COVERED.has(id)) continue;
    const extra = UNPORTED_NOTE[id] ? `; ${UNPORTED_NOTE[id]}` : '';
    record(
      caseResult({
        id,
        status: 'not_implemented',
        note: `No Linux implementation yet: ${UNPORTED[id]} has it on Windows${extra}.`,
      }),
    );
  }

  // A case whose module threw, or which a module never returned, is written as `skipped` rather than left missing: a
  // reader has to be able to tell "did not run" from "ran and failed" and from "has no Linux implementation at all".
  const skippedBecause = (id, reason) =>
    record(
      caseResult({
        id,
        status: 'skipped',
        note: `This case did not run: ${reason}. Nothing about it was checked, so it is neither a pass nor a failure.`,
      }),
    );

  const runGroup = async (label, ids, run) => {
    console.log(`-- ${label}`);
    let failure = null;
    try {
      for (const result of await run()) record(result);
    } catch (err) {
      failure = err;
      console.error(`the ${label} run threw before it returned every case: ${err?.stack ?? err}`);
    }
    // Results the module built but never returned - the ones before the throw - are still evidence.
    for (const result of PRODUCED.splice(0)) if (!byId.has(result.case)) record(result);
    for (const id of ids) {
      if (byId.has(id)) continue;
      skippedBecause(id, failure ? `${label} stopped on an error: ${failure.message}` : `${label} returned no result for it`);
    }
  };

  for (const { module, label, ids } of ORDER) {
    await runGroup(label, ids, async () => {
      const loaded = await import(module);
      return loaded.default();
    });
  }
  await runGroup('POC-014', ['POC-014'], async () => {
    const audit = (await import('./audit.mjs')).default;
    return [await audit({ restart: restartApi })];
  });
  await runGroup('POC-015', ['POC-015'], async () => {
    const last = (await import('./cases-f.mjs')).default;
    return last();
  });

  writeSummary(byId);
  const covered = [...byId.values()].filter((r) => COVERED.has(r.case));
  const count = (status) => covered.filter((r) => r.status === status).length;
  const skipped = count('skipped');
  console.log(
    `${covered.length} covered case(s): ${count('pass')} pass, ${count('partial')} partial, ${count('fail')} fail, ` +
      `${count('inconclusive')} inconclusive, ${skipped} skipped. ${byId.size - covered.length} not implemented on Linux. ` +
      `Evidence: ${RUN_DIR}`,
  );
  if (count('fail') > 0 || count('inconclusive') > 0 || skipped > 0) return 1;
  if (count('partial') > 0) return 2;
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
