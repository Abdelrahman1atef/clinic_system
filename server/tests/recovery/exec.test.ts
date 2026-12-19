/**
 * 079 (WP-06): the child process, and the two things about it that a hang depends on.
 *
 * The service's guarantee is that no child outlives its deadline, and the other half of that guarantee is that a child which has nothing to wait for
 * does not wait anyway. `spawn` with the default `stdio: 'pipe'` gives every child an open stdin, and a child that reads stdin - `psql` asking for a
 * password the connection string did not carry - blocks on it until the deadline kills it. On `windows-latest` that was forty-five minutes of silence
 * reported as a timed-out backup, with the prompt itself on the stream the report did not read.
 *
 * These cases run a real child, because the behaviour is a file descriptor: node reading its own stdin until end-of-file is the shape of the hang, and
 * a stub spawn cannot have one.
 */

import { spawnChild } from '../../src/recovery/exec';

/** A child that exits only when its stdin reaches end-of-file: the shape of every password prompt. */
const readsStdinUntilEnd = (timeoutMs: number) =>
  spawnChild({
    file: process.execPath,
    args: ['-e', 'process.stdin.resume(); process.stdin.on("end", () => process.exit(0));'],
    env: process.env,
    timeoutMs,
  });

describe('a child with a deadline', () => {
  it('closes stdin when the caller has nothing to say, so a reader is not left waiting for an answer', async () => {
    const started = Date.now();
    const result = await readsStdinUntilEnd(10_000);
    const elapsed = Date.now() - started;

    expect(result.timedOut).toBe(false);
    expect(result.code).toBe(0);
    // Well inside the deadline: the point is that it finished because stdin ended, not because the timer killed it.
    expect(elapsed).toBeLessThan(5_000);
  });

  it('writes what the caller does have to say, and then closes it', async () => {
    const result = await spawnChild({
      file: process.execPath,
      args: ['-e', 'let text = ""; process.stdin.on("data", (chunk) => (text += chunk)); process.stdin.on("end", () => { process.stdout.write(text.toUpperCase()); process.exit(0); });'],
      env: process.env,
      timeoutMs: 10_000,
      stdin: 'objectives\n',
    });

    expect(result.timedOut).toBe(false);
    expect(result.stdout).toBe('OBJECTIVES\n');
  });

  it('still kills a child that outlives its deadline, and says it timed out', async () => {
    // The other half: closing stdin must not turn a child that genuinely hangs into one that is waited on forever.
    const result = await spawnChild({
      file: process.execPath,
      args: ['-e', 'setTimeout(() => process.exit(0), 30_000);'],
      env: process.env,
      timeoutMs: 500,
    });

    expect(result.timedOut).toBe(true);
  });
});
