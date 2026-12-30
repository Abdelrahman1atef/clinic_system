/**
 * 079 (WP-06 slice 2, #1096): the handover - the second half of the apply, and how it is started.
 *
 * The apply's own process is terminated at the moment the installer's run ends. That was measured, not inferred: `replacing` printed its success line, the
 * journal stopped at the phase the driver had just recorded, and the process was gone with exit -1 while a copy of the same image in `%TEMP%` and a
 * `cmd.exe` beside it kept writing heartbeats. Three heads eliminated the image name, the folder and the ancestor relationship; what none of them can
 * eliminate is the requirement itself, because a program cannot be trusted to survive being replaced.
 *
 * So the apply does not try to. `backing_up`, `stopping` and `replacing` run in the process that was started, and the phases after `replacing` are run by a
 * successor that the Task Scheduler owns - not a child of this process, not a descendant of the driver, and **started before the installer runs**. The journal
 * is the handover: the successor writes `replacing/done` with a note naming itself, and then its own `migrating/started`. A journal that ends at
 * `replacing/started` is a handover that has not happened yet, which is visible, and `apply --continue` is the way out of it.
 *
 * Three rules keep this from becoming a second copy of the update:
 *
 *   - The successor is prepared **before** `replacing` runs, and `replacing` **starts** it before it runs the installer. Starting it after the installer
 *     finishes is what the lane measured failing: the start is issued by the process the installer ends, and in the direct-driver configuration that
 *     process is gone before it can issue it - the journal stopped at `replacing/started` with every service stopped and nothing left to continue it.
 *   - The successor does not run the phases on a schedule. It waits for **the condition the installer itself satisfies**: the installation record reports the
 *     package's version. `write-installation-record.ps1` is called by `installer.nsh` at the end of a successful install, so a half-replaced program cannot
 *     satisfy it. A wait that expires is not a hang: the gate says so in its log, the CLI it starts records `replacing/failed` with the reason, and the
 *     journal stays readable.
 *   - The successor runs the program that was just installed: its own node, its own CLI and its own driver. That is why the wait is in the wrapper and not in
 *     the CLI - a successor started before the installer that ran the CLI immediately would be running the *old* program's orchestrator. The wrapper waits,
 *     then starts the file that the replacement put there. Otherwise the old version would be finishing the new version's update.
 *
 * The plan is a pure function of the paths, so what is handed over is testable without Windows; one function performs it.
 */
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

/**
 * The task's name. Fixed rather than per attempt: one apply runs at a time on a machine (the journal is one per installation, and a second apply is refused
 * while a phase is open), so a second attempt overwrites the first's task instead of leaving a scheduled task nobody can account for.
 */
export const CONTINUATION_TASK = 'KelancareApplyContinue';

/**
 * How long the successor waits for the installation to report the package's version before it starts the CLI anyway and lets it record the failure.
 *
 * Fifteen minutes, and a number rather than "as long as it takes": `replacing` is the installer's real run, which the lane measures at about 450s, so the
 * bound is generous against a slow machine and still finite. An unbounded wait in an installer is its own defect - it turns "the replacement did not land"
 * into "the update is still going", which is the one thing an operator cannot act on.
 */
export const GATE_SECONDS = 900;

/** Everything the successor is: what runs, with which arguments, where its output goes, and the files that say so afterwards. */
export type Continuation = {
  taskName: string;
  /** The `.cmd` the task runs. A file rather than a command line because `schtasks /tr` takes one string and a path with spaces in it is what it misreads. */
  wrapper: string;
  wrapperText: string;
  /** The wait, as its own file: a `.cmd` one-liner that polls JSON is unreadable, and this is the part that decides when the phases run. */
  gate: string;
  gateText: string;
  /** The successor's own stdout and stderr, appended. The journal says which phases ran; this says what they printed. */
  log: string;
  /** The successor's exit code, written by the wrapper after the program exits: a successor that died before writing a journal entry still left a number. */
  exitFile: string;
  /** What an operator - or a lane - reads to find the task without being told its name by hand. */
  record: string;
  /** `node`, the CLI, and the flags that make it a continuation. The same words the wrapper runs. */
  command: string[];
};

/** The data root as the driver means it: the folder the journal is in, one per installation. */
export const continuationRoot = (journalFile: string): string => path.dirname(path.resolve(journalFile));

const quoted = (value: string): string => `"${value}"`;

/**
 * What the successor will be, before anything is created.
 *
 * `driver` is the driver the successor will run. The caller decides it - the installed copy when the installation carries one, because that is the program
 * that was just installed - and this function does not second-guess it.
 *
 * `version` is the package's own version, and it is the whole of the wait: the successor does not run on a schedule, it runs when the installation record
 * says the installer landed that version.
 */
export const continuationPlan = (input: {
  journalFile: string;
  node: string;
  cli: string;
  packageDir: string;
  driver: string;
  installationDir: string;
  configurationDir: string;
  version: string;
}): Continuation => {
  const root = continuationRoot(input.journalFile);
  const wrapper = path.join(root, 'apply-continue.cmd');
  const gate = path.join(root, 'apply-continue-gate.ps1');
  const log = path.join(root, 'apply-continue.log');
  const exitFile = path.join(root, 'apply-continue.exit');
  const record = path.join(root, 'apply-continue.json');
  const command = [
    input.node,
    input.cli,
    'apply',
    '--continue',
    '--package', input.packageDir,
    '--driver', input.driver,
    '--journal', input.journalFile,
    '--installation', input.installationDir,
    '--configuration', input.configurationDir,
  ];
  // One line per step, and the exit code kept: the wrapper is the only thing that knows the successor's answer, because the successor's own caller is the
  // Task Scheduler and nobody reads that.
  // The paths are quoted because a clinic's data root or program folder can carry a space, and a flag is not: `"--continue"` is read as the flag by the CLI,
  // but a wrapper nobody can read is a wrapper nobody will check.
  const rendered = command.map((token) => (token.startsWith('--') || token === 'apply' ? token : quoted(token))).join(' ');
  // The wait, then the program the wait was for. The gate exits 0 whichever way it went, because the CLI is the one that decides and records: a gate that
  // also decided would be a second copy of the rule, in a language the tests cannot drive.
  const installationRecord = path.join(input.configurationDir, 'installation.json');
  const wrapperText = [
    '@echo off',
    `powershell -NoProfile -ExecutionPolicy Bypass -File ${quoted(gate)} -Record ${quoted(installationRecord)} -Journal ${quoted(input.journalFile)} -Version ${quoted(input.version)} -Seconds ${GATE_SECONDS} >> ${quoted(log)} 2>&1`,
    `${rendered} >> ${quoted(log)} 2>&1`,
    `echo %ERRORLEVEL% > ${quoted(exitFile)}`,
    '',
  ].join('\r\n');
  // Two ways out of the wait, and both of them are conditions rather than a clock: the installation reports the package's version (the installer landed), or
  // the journal stopped saying `replacing/started` (something else already decided this phase - a failed installer, a driver that recorded the failure). The
  // bound is the third, and it is a failure rather than a success: it exits 0 so the CLI runs and records why.
  const gateText = [
    '#Requires -Version 5.1',
    '# The successor waits here, not in the CLI (#1096).',
    '#',
    '# It is started before the installer runs, so that whatever ends the installer cannot end the thing that continues the update. The cost of that is that',
    '# the CLI on disk is still the old version when this file starts - so the wait comes first, and the CLI it launches afterwards is the one the replacement',
    '# put there. A wait for a version is not a timer: `write-installation-record.ps1` is called by `installer.nsh` at the end of a successful install, so a',
    '# half-replaced program cannot satisfy it, and an installer that failed cannot either.',
    'param(',
    '  [Parameter(Mandatory = $true)][string]$Record,',
    '  [Parameter(Mandatory = $true)][string]$Journal,',
    '  [Parameter(Mandatory = $true)][string]$Version,',
    '  [Parameter(Mandatory = $true)][int]$Seconds',
    ')',
    "$ErrorActionPreference = 'Continue'",
    '$started = Get-Date',
    '$deadline = $started.AddSeconds($Seconds)',
    '$saw = \'no record\'',
    'while ($true) {',
    '  if (Test-Path -LiteralPath $Record) {',
    '    try { $state = Get-Content -LiteralPath $Record -Raw | ConvertFrom-Json } catch { $state = $null }',
    '    if ($null -ne $state -and $null -ne $state.PSObject.Properties[\'version\']) { $saw = [string]$state.version }',
    '    if ($saw -eq $Version) {',
    '      Write-Host (\'GATE  the installation reports \' + $saw + \' after \' + [math]::Round(((Get-Date) - $started).TotalSeconds, 1) + \'s, so the replacement landed and the phases after it may run\')',
    '      exit 0',
    '    }',
    '  }',
    '  # The journal says whether this phase is still the one waiting. A `failed` entry, or anything after `replacing`, means somebody else already decided.',
    '  if (Test-Path -LiteralPath $Journal) {',
    '    try { $journal = Get-Content -LiteralPath $Journal -Raw | ConvertFrom-Json } catch { $journal = $null }',
    '    if ($null -ne $journal -and $null -ne $journal.entries -and $journal.entries.Count -gt 0) {',
    '      $last = $journal.entries[$journal.entries.Count - 1]',
    '      if (-not ([string]$last.phase -eq \'replacing\' -and [string]$last.state -eq \'started\')) {',
    '        Write-Host (\'GATE  the journal says \' + [string]$last.phase + \'/\' + [string]$last.state + \', so this phase is not waiting on the installer any more; the CLI decides what that means\')',
    '        exit 0',
    '      }',
    '    }',
    '  }',
    '  if ((Get-Date) -ge $deadline) {',
    '    Write-Host (\'GATE  waited \' + $Seconds + \'s and the installation reports \' + $saw + \', not \' + $Version + \': the replacement did not land, and the CLI records why\')',
    '    exit 0',
    '  }',
    '  Start-Sleep -Seconds 2',
    '}',
    '',
  ].join('\r\n');
  return { taskName: CONTINUATION_TASK, wrapper, wrapperText, gate, gateText, log, exitFile, record, command };
};

export type SpawnOutcome = { status: number | null; error?: Error; stderr?: Buffer | string | null };

/** The one thing this module reaches outside itself for, so a case can drive both answers without a Task Scheduler. */
export type Runner = (file: string, args: readonly string[]) => SpawnOutcome;

const runSchtasks: Runner = (file, args) => spawnSync(file, [...args], { windowsHide: true, encoding: 'utf8' });

/**
 * Create the successor. It is created and **not** started: `replacing` starts it once the installation reports the package's version, so a machine whose
 * installer failed does not leave a continuation running over a half-replaced program.
 *
 * A failure is returned rather than thrown, because the caller's answer is a refusal before anything is stopped - not a crash in a phase.
 */
export const createContinuation = (continuation: Continuation, run: Runner = runSchtasks): { ok: true } | { ok: false; message: string } => {
  try {
    fs.mkdirSync(path.dirname(continuation.wrapper), { recursive: true });
    // The successor's log and exit file are per attempt, not per machine: the wrapper appends, so a second attempt's log would open with the first attempt's
    // words and a reader would take them for this one's. Removed here, where the attempt begins, rather than trusted to be empty.
    for (const file of [continuation.log, continuation.exitFile]) {
      try { fs.rmSync(file, { force: true }); } catch { /* a file a running successor still holds is not this attempt's to remove */ }
    }
    fs.writeFileSync(continuation.wrapper, continuation.wrapperText, 'utf8');
    fs.writeFileSync(continuation.gate, continuation.gateText, 'utf8');
    fs.writeFileSync(continuation.record, `${JSON.stringify({
      task: continuation.taskName,
      wrapper: continuation.wrapper,
      gate: continuation.gate,
      log: continuation.log,
      exit: continuation.exitFile,
      command: continuation.command,
    }, null, 2)}\n`, 'utf8');
  } catch (error) {
    return { ok: false, message: `the continuation could not be written to ${continuation.wrapper}: ${(error as Error).message}` };
  }
  // `/rl highest` because the successor starts services and runs the schema, which the first half needed the same rights for; a task created without it
  // would run the second half as an unelevated account and fail at `starting`, after the program was already replaced.
  const created = run('schtasks.exe', ['/create', '/tn', continuation.taskName, '/tr', quoted(continuation.wrapper), '/sc', 'once', '/st', '00:00', '/f', '/rl', 'highest']);
  const said = `${created.stderr ?? ''}`.trim();
  if (created.error) return { ok: false, message: `the continuation task could not be created: ${created.error.message}` };
  if (created.status !== 0) {
    return { ok: false, message: `the continuation task could not be created: schtasks exited ${String(created.status)}${said === '' ? '' : `: ${said}`}` };
  }
  return { ok: true };
};

/**
 * Remove the successor's task. Called when the apply stops before the handover, so a task that never ran cannot fire at the hour it was created for, and by
 * the successor itself at the end of its own run. Best effort by design: a task left behind is untidy, and failing an update over one would be worse.
 */
export const removeContinuation = (taskName: string, run: Runner = runSchtasks): SpawnOutcome => run('schtasks.exe', ['/delete', '/tn', taskName, '/f']);
