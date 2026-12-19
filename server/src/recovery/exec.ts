/**
 * 079 (WP-06): one child process, with a bound on its life.
 *
 * The service's whole job is to keep a schedule, so a child that never returns is the one failure that would take the schedule with it. Every call
 * here has a deadline, and a child that outlives it is killed and reported as `timedOut` rather than as a failed backup - those are different facts
 * and a clinic acts on them differently.
 *
 * On Windows `kill` is `TerminateProcess`, so a killed shell runs no trap: `backup.sh`'s EXIT trap does not write its row, and the run's record is
 * the one this service writes. That is a real limitation of the native installation and it is stated in the README rather than papered over.
 */

import { spawn } from 'child_process';

export interface ChildResult {
  code: number | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
}

export interface SpawnInput {
  file: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd?: string;
  timeoutMs: number;
  /** Written to the child's stdin and closed. `rehearsal-record.sh` reads its objectives this way. */
  stdin?: string;
}

/**
 * A hook for the one caller that has to be able to stop the child: the service, on its way down. Without it a service stop is a `TerminateProcess` on
 * node, which leaves `pg_dump` and `rclone` running as orphans and a backup half-written on the clinic's disk - the worst moment to leave one.
 */
export interface SpawnHooks {
  onSpawn?: (child: { kill: () => void }) => void;
}

export type SpawnFn = (input: SpawnInput, hooks?: SpawnHooks) => Promise<ChildResult>;

/** How long a child gets between the polite kill and the forced one. */
const KILL_GRACE_MS = 10_000;

export const spawnChild: SpawnFn = (input, hooks) =>
  new Promise<ChildResult>((resolve, reject) => {
    const child = spawn(input.file, input.args, {
      cwd: input.cwd,
      env: input.env,
      windowsHide: true,
      // The arguments are passed as an argv array, never as a shell string: a path with a space in it is then one argument, which is the defect the
      // installer learned about the hard way.
      shell: false,
    });

    // The pipe is closed either way. Leaving it open when the caller had nothing to say meant a child that reads stdin - `psql` asking for a password the
    // connection string did not carry - blocked until its deadline instead of failing in a second. That is the forty-five-minute hang on
    // `windows-latest`: `documents: 0`, no output, and the timeout blamed on the backup rather than on a prompt nobody could answer.
    if (input.stdin !== undefined) child.stdin?.end(input.stdin);
    else child.stdin?.end();

    if (hooks && hooks.onSpawn) hooks.onSpawn({ kill: () => child.kill() });

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let killTimer: NodeJS.Timeout | null = null;

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk;
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
      killTimer = setTimeout(() => child.kill('SIGKILL'), KILL_GRACE_MS);
    }, input.timeoutMs);

    const clear = (): void => {
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
    };

    child.on('error', (error) => {
      clear();
      reject(error);
    });

    // `exit` gives the status; `close` gives the last of the output. After a kill they can be a long way apart, because the shell's own children
    // still hold the pipes: a killed `bash` running `sleep 30` leaves `sleep` holding stdout open for another thirty seconds, and waiting for `close`
    // alone would make a bounded run unbounded. So the status is taken at `exit`, the output at `close`, and the wait for `close` is bounded.
    let exitCode: number | null = null;
    let settled = false;
    const settle = (): void => {
      if (settled) return;
      settled = true;
      clear();
      child.stdout?.destroy();
      child.stderr?.destroy();
      resolve({ code: exitCode, timedOut, stdout, stderr });
    };

    child.on('exit', (code) => {
      exitCode = code;
      if (timedOut) {
        // A killed child has no more output to wait for that matters, and its orphans may hold the pipes open indefinitely.
        setTimeout(settle, 250);
      }
    });

    child.on('close', (code) => {
      if (exitCode === null) exitCode = code;
      settle();
    });
  });
