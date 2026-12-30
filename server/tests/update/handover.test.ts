import fs from 'fs';
import os from 'os';
import path from 'path';

import { CONTINUATION_TASK, continuationPlan, createContinuation, GATE_SECONDS, removeContinuation, type Runner } from '../../src/cli/update/handover';

/**
 * 079 (WP-06 slice 2, #1096): the handover - what the second half of an apply is, and how it is started.
 *
 * The apply's own process is terminated at the moment the installer's run ends, so the phases after `replacing` run in a process `replacing` starts. This
 * suite holds the parts that decide what that process is: the command it runs, the wrapper the Task Scheduler is given, and the two answers a creation can
 * have. What it cannot prove here is that Windows starts it - that is the lane's, and the lane reads the successor's own first journal entry rather than the
 * fact that a task was asked to run.
 */

const directory = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'update-handover-'));

const planFor = (root: string) => continuationPlan({
  journalFile: path.join(root, 'apply-journal.json'),
  node: 'C:\\Program Files\\Kelancare\\Host\\node\\node.exe',
  cli: 'C:\\Program Files\\Kelancare\\Host\\app\\dist\\cli\\update\\cli.js',
  packageDir: 'C:\\ProgramData\\Kelancare\\Updates\\0.1.1',
  driver: 'C:\\Program Files\\Kelancare\\Host\\app\\deploy\\windows\\update\\apply-update.ps1',
  installationDir: 'C:\\Program Files\\Kelancare\\Host\\app',
  configurationDir: 'C:\\ProgramData\\Kelancare\\Configuration',
  version: '0.1.1',
});

it('runs the second half from the program that was installed, with the flags the CLI parses', () => {
  const plan = planFor(directory());
  // The installed program, not the copy that performed the replacement: the old version must not finish the new version's update.
  expect(plan.command[0]).toBe('C:\\Program Files\\Kelancare\\Host\\node\\node.exe');
  expect(plan.command[1]).toBe('C:\\Program Files\\Kelancare\\Host\\app\\dist\\cli\\update\\cli.js');
  expect(plan.command.slice(2, 4)).toEqual(['apply', '--continue']);
  const at = (flag: string): string | undefined => {
    const index = plan.command.indexOf(flag);
    return index === -1 ? undefined : plan.command[index + 1];
  };
  expect(at('--package')).toBe('C:\\ProgramData\\Kelancare\\Updates\\0.1.1');
  expect(at('--driver')).toBe('C:\\Program Files\\Kelancare\\Host\\app\\deploy\\windows\\update\\apply-update.ps1');
  expect(at('--journal')).toBe(path.join(path.dirname(plan.record), 'apply-journal.json'));
  expect(at('--installation')).toBe('C:\\Program Files\\Kelancare\\Host\\app');
  expect(at('--configuration')).toBe('C:\\ProgramData\\Kelancare\\Configuration');
  // And no gate: the installation reports the package's own version by now, so a gate here would refuse the update it is in the middle of.
  expect(plan.command).not.toContain('--signature');
  expect(plan.command).not.toContain('--migrations');
});

it('quotes every path in the wrapper, and keeps the exit code nobody else would see', () => {
  const plan = planFor(directory());
  // `schtasks /tr` takes one string, and a path with spaces in it is exactly what it misreads - so the task runs a file, and the file quotes its arguments.
  expect(plan.wrapperText).toContain('"C:\\Program Files\\Kelancare\\Host\\node\\node.exe" "C:\\Program Files\\Kelancare\\Host\\app\\dist\\cli\\update\\cli.js" apply --continue');
  expect(plan.wrapperText).toContain(`>> "${plan.log}" 2>&1`);
  // The successor's caller is the Task Scheduler, which nobody reads: the wrapper is the only thing that can keep its answer.
  expect(plan.wrapperText).toContain(`echo %ERRORLEVEL% > "${plan.exitFile}"`);
  expect(plan.wrapperText.startsWith('@echo off')).toBe(true);
});

it('creates the successor without starting it, and records where it is', () => {
  const root = directory();
  const plan = planFor(root);
  const calls: Array<{ file: string; args: readonly string[] }> = [];
  const run: Runner = (file, args) => {
    calls.push({ file, args });
    return { status: 0, stderr: '' };
  };
  expect(createContinuation(plan, run)).toEqual({ ok: true });
  expect(calls).toHaveLength(1);
  // Created, not run: `replacing` starts it, and only once the installation reports the package's version. A successor started now would run `migrating`
  // over a program that is about to be replaced.
  expect(calls[0].file).toBe('schtasks.exe');
  expect(calls[0].args).toEqual(['/create', '/tn', CONTINUATION_TASK, '/tr', `"${plan.wrapper}"`, '/sc', 'once', '/st', '00:00', '/f', '/rl', 'highest']);
  expect(calls[0].args).not.toContain('/run');
  // `/rl highest`: the successor starts services and runs the schema, which the first half needed the same rights for.
  expect(calls[0].args[calls[0].args.length - 1]).toBe('highest');
  // The wrapper and the record are on disk, so a person - and the lane - can find the task without being told its name by hand.
  expect(fs.readFileSync(plan.wrapper, 'utf8')).toBe(plan.wrapperText);
  const record = JSON.parse(fs.readFileSync(plan.record, 'utf8')) as { task: string; wrapper: string; command: string[] };
  expect(record.task).toBe(CONTINUATION_TASK);
  expect(record.wrapper).toBe(plan.wrapper);
  expect(record.command).toEqual(plan.command);
});

it('starts every attempt with no words from the last one', () => {
  // The wrapper appends to its log, and the log and the exit file live at one path per machine. Left alone, a second attempt's log opens with the first
  // attempt's words, and a reader takes them for this attempt's - the same defect as a fixture shared across steps and mutated rather than created per
  // step. Removed where the attempt begins.
  const plan = planFor(directory());
  fs.writeFileSync(plan.log, 'the previous attempt said this\n', 'utf8');
  fs.writeFileSync(plan.exitFile, '5\n', 'utf8');
  expect(createContinuation(plan, () => ({ status: 0, stderr: '' }))).toEqual({ ok: true });
  expect(fs.existsSync(plan.log)).toBe(false);
  expect(fs.existsSync(plan.exitFile)).toBe(false);
  // And the wrapper is written fresh, so a stale one cannot be run by the task either.
  expect(fs.readFileSync(plan.wrapper, 'utf8')).toBe(plan.wrapperText);
});

it('answers a creation that failed instead of throwing, because the refusal comes before anything is stopped', () => {
  const plan = planFor(directory());
  const run: Runner = () => ({ status: 1, stderr: 'ERROR: Access is denied.\r\n' });
  const created = createContinuation(plan, run);
  expect(created.ok).toBe(false);
  // The sentence names what failed and what the Task Scheduler said, so the refusal the caller prints has a reason in it.
  expect(created.ok ? '' : created.message).toContain('schtasks exited 1');
  expect(created.ok ? '' : created.message).toContain('Access is denied.');
  // And the wrapper stays on disk: an operator can run it by hand, which is the recovery the refusal points at.
  expect(fs.existsSync(plan.wrapper)).toBe(true);
});

it('removes the task by name, best effort', () => {
  const calls: Array<{ file: string; args: readonly string[] }> = [];
  removeContinuation(CONTINUATION_TASK, (file, args) => {
    calls.push({ file, args });
    return { status: 1, stderr: 'ERROR: The task cannot be deleted because it is currently running.' };
  });
  expect(calls[0].file).toBe('schtasks.exe');
  expect(calls[0].args).toEqual(['/delete', '/tn', CONTINUATION_TASK, '/f']);
});

it('waits for the version the installer landed before it runs the phases, and bounds the wait', () => {
  const plan = planFor(directory());
  // The successor is started before the installer runs (#1096), so the program on disk is still the old one when the task starts. The wrapper therefore
  // waits first and starts the CLI afterwards - that is what makes the orchestrator the program the replacement put there, and it is why the wait is not
  // in the CLI.
  const gateLine = plan.wrapperText.split('\r\n').find((line) => line.includes('apply-continue-gate.ps1'));
  if (gateLine === undefined) throw new Error('the wrapper no longer runs the gate, so nothing waits for the installer before the phases run');
  const cliLine = plan.wrapperText.split('\r\n').findIndex((line) => line.includes('cli.js') && line.includes('apply --continue'));
  expect(plan.wrapperText.split('\r\n').indexOf(gateLine)).toBeLessThan(cliLine);
  // The condition is the installation record reporting the package's version, not a timer: `write-installation-record.ps1` is called by `installer.nsh` at
  // the end of a successful install, so nothing half-replaced satisfies it.
  expect(gateLine).toContain(`-Record "${path.join('C:\\ProgramData\\Kelancare\\Configuration', 'installation.json')}"`);
  expect(gateLine).toContain('-Version "0.1.1"');
  expect(gateLine).toContain(`-Seconds ${GATE_SECONDS}`);
  expect(gateLine).toContain(`-Journal "${path.join(path.dirname(plan.record), 'apply-journal.json')}"`);
  // And the gate decides nothing itself: it exits 0 on every path, so the CLI is the one that records what the wait found.
  expect(plan.gateText).toContain("if ($saw -eq $Version) {");
  expect(plan.gateText).toContain("if ((Get-Date) -ge $deadline) {");
  expect(plan.gateText).not.toContain('exit 1');
  // Two ways out that are conditions rather than a clock: the version landed, or the journal stopped saying `replacing/started` because something else
  // already decided this phase.
  expect(plan.gateText).toContain("-not ([string]$last.phase -eq 'replacing' -and [string]$last.state -eq 'started')");
  // A bound, said out loud, because an unbounded wait in an installer turns "the replacement did not land" into "the update is still going".
  expect(GATE_SECONDS).toBe(900);
  expect(plan.gateText).toContain('Start-Sleep -Seconds 2');
});

it('writes the gate beside the wrapper, and records it where an operator can find it', () => {
  const root = directory();
  const plan = planFor(root);
  const calls: string[][] = [];
  const run: Runner = (_file, args) => { calls.push([...args]); return { status: 0 }; };
  const created = createContinuation(plan, run);
  expect(created.ok).toBe(true);
  expect(fs.readFileSync(plan.gate, 'utf8')).toBe(plan.gateText);
  expect(plan.gate).toBe(path.join(path.dirname(plan.record), 'apply-continue-gate.ps1'));
  expect(fs.readFileSync(plan.record, 'utf8')).toContain('apply-continue-gate.ps1');
});
