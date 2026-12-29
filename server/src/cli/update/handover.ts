/**
 * 079 (WP-06 slice 2, #1096): the handover - the second half of the apply, and how it is started.
 *
 * The apply's own process is terminated at the moment the installer's run ends. That was measured, not inferred: `replacing` printed its success line, the
 * journal stopped at the phase the driver had just recorded, and the process was gone with exit -1 while a copy of the same image in `%TEMP%` and a
 * `cmd.exe` beside it kept writing heartbeats. Three heads eliminated the image name, the folder and the ancestor relationship; what none of them can
 * eliminate is the requirement itself, because a program cannot be trusted to survive being replaced.
 *
 * So the apply does not try to. `backing_up`, `stopping` and `replacing` run in the process that was started, and the phases after `replacing` are run by a
 * successor that the Task Scheduler owns - not a child of this process, not a descendant of the driver, and started only once the installer has finished.
 * The journal is the handover: the driver writes `replacing/done` with a note naming the successor, and the successor writes `migrating/started`. A journal
 * that ends at the first without the second is a handover that did not happen, which is visible, and `apply --continue` is the way out of it.
 *
 * Three rules keep this from becoming a second copy of the update:
 *
 *   - The successor is prepared **before** `replacing` runs. A successor started after the installer finishes would have to be started by the process the
 *     installer ends, which is the defect this exists to remove. Preparing it is only `schtasks /create`; the driver presses the button, and only once the
 *     installation reports the package's version.
 *   - If the successor cannot be prepared, the apply stops **before** it replaces anything. An update that replaces the program and cannot migrate it is
 *     worse than an update that never started, so the refusal comes first and it says why.
 *   - The successor runs the program that was just installed: its own node, its own CLI and its own driver, the same preference `migrating` already gives to
 *     the installed `schema.ps1`. Otherwise the old version would be finishing the new version's update.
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

/** Everything the successor is: what runs, with which arguments, where its output goes, and the files that say so afterwards. */
export type Continuation = {
  taskName: string;
  /** The `.cmd` the task runs. A file rather than a command line because `schtasks /tr` takes one string and a path with spaces in it is what it misreads. */
  wrapper: string;
  wrapperText: string;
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
 */
export const continuationPlan = (input: {
  journalFile: string;
  node: string;
  cli: string;
  packageDir: string;
  driver: string;
  installationDir: string;
  configurationDir: string;
}): Continuation => {
  const root = continuationRoot(input.journalFile);
  const wrapper = path.join(root, 'apply-continue.cmd');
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
  const wrapperText = [
    '@echo off',
    `${rendered} >> ${quoted(log)} 2>&1`,
    `echo %ERRORLEVEL% > ${quoted(exitFile)}`,
    '',
  ].join('\r\n');
  return { taskName: CONTINUATION_TASK, wrapper, wrapperText, log, exitFile, record, command };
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
    fs.writeFileSync(continuation.record, `${JSON.stringify({
      task: continuation.taskName,
      wrapper: continuation.wrapper,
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
export const removeContinuation = (taskName: string, run: Runner = runSchtasks): void => {
  run('schtasks.exe', ['/delete', '/tn', taskName, '/f']);
};
