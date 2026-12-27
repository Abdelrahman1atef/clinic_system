/**
 * 079 (WP-06): one backup tick, against a real shell.
 *
 * The classification is the part that decides what the clinic is told, so it is tested by running `bash` and reading what the shell actually prints,
 * not by handing the classifier a string somebody wrote to match it. `backup.sh` and `target-guard.sh` already emit their reasons as JSON alert
 * lines, and the service's job is to carry those reasons through rather than to invent a vocabulary of its own.
 */

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { classifyBackupResult, runBackup } from '../../src/recovery/run';
import { spawnChild } from '../../src/recovery/exec';

const BASH = process.env.SHELL && fs.existsSync(process.env.SHELL) ? process.env.SHELL : 'bash';

let dir = '';
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-run-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const script = (name: string, body: string): string => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return file;
};

describe('classifying what the shell said', () => {
  it('is a success when it exits 0, with the document count it printed', () => {
    const result = classifyBackupResult({
      code: 0,
      timedOut: false,
      stdout: 'backup: starting 20261219T170000Z\nbackup: 3 documents encrypted to /d/clinic-backup/files/\nbackup: ok 20261219T170000Z (hourly/20261219T170000Z.dump.age)\n',
      stderr: '',
    });
    expect(result.outcome).toBe('success');
    expect(result.reason).toBeNull();
    expect(result.documents).toBe(3);
  });

  it('carries the reason the shell already chose, not a paraphrase of it', () => {
    const result = classifyBackupResult({
      code: 1,
      timedOut: false,
      stdout: 'backup: starting 20261219T170000Z\n',
      stderr:
        '{"event":"backup_target_missing","target":"/d/clinic-backup","reason":"the target directory does not exist"}\n' +
        '{"event":"backup_failed","ts":"20261219T170000Z","reason":"backup-target"}\n',
    });
    expect(result.outcome).toBe('failed');
    expect(result.reason).toBe('backup-target');
    // The detail is the sentence the operator can act on, and it comes from the same output rather than from the exit code.
    expect(result.detail).toContain('the target directory does not exist');
  });

  it('keeps the detail of a refusal that names what it found', () => {
    const result = classifyBackupResult({
      code: 1,
      timedOut: false,
      stdout: '',
      stderr: '{"event":"backup_failed","ts":"20261219T170000Z","reason":"files-unencrypted","count":2,"files":["a/b.pdf","c/d.pdf"]}\n',
    });
    expect(result.reason).toBe('files-unencrypted');
    expect(result.detail).toContain('a/b.pdf');
  });

  it('is a failure with the exit code when the shell died without a reason', () => {
    const result = classifyBackupResult({ code: 7, timedOut: false, stdout: '', stderr: 'bash: backup.sh: No such file or directory\n' });
    expect(result.outcome).toBe('failed');
    expect(result.reason).toBe('exit-7');
    expect(result.detail).toContain('No such file or directory');
  });

  it('is its own outcome when the service was stopped while the run was going', () => {
    // A child terminated by the service, not by its own bound: no exit code, no timeout. Calling that a failed backup would be a lie about the
    // backup, and calling it a success would be a lie about the hour.
    const result = classifyBackupResult({ code: null, timedOut: false, stdout: 'backup: starting 20261219T170000Z\n', stderr: '' });
    expect(result.outcome).toBe('stopped-by-service');
    expect(result.reason).toBe('stopped-by-service');
  });

  it('is a timeout, not a failure of the backup, when the service had to kill it', () => {
    const result = classifyBackupResult({ code: null, timedOut: true, stdout: 'backup: starting\n', stderr: '' });
    expect(result.outcome).toBe('timed-out');
    expect(result.reason).toBe('timeout');
  });

  it('keeps the last line of stderr in a timeout, because a hang explains itself there', () => {
    // A forty-five-minute timeout on windows-latest reported only stdout's last line - the target guard's - and read as a silent hang. `psql` asks for a
    // password on stderr, so a run that is waiting for one says so on the stream the detail used to ignore.
    const result = classifyBackupResult({
      code: null,
      timedOut: true,
      stdout: 'backup: target ok; checking the role may read every table\n',
      stderr: 'Password for user clinic_bypass: \n',
    });
    expect(result.detail).toContain('checking the role may read every table');
    expect(result.detail).toContain('Password for user clinic_bypass:');
  });

  it('does not read a success out of a run that printed no ok line', () => {
    // The shell writes `backup: ok <ts>` only after the upload, the retention and the documents mirror. An exit 0 without it is a run that was cut
    // short by something the script could not see, and calling it a success is the false green this whole service exists to avoid.
    const result = classifyBackupResult({ code: 0, timedOut: false, stdout: 'backup: starting 20261219T170000Z\n', stderr: '' });
    expect(result.outcome).toBe('failed');
    expect(result.reason).toBe('no-ok-line');
  });
});

// #887: the shell's row carries the scope it decided whatever happened next, so the service's record of the same run must not answer `unknown`.
describe('the scope of a run that did not succeed (#887)', () => {
  const said = '{"event":"backup_scope","ts":"20261219T170000Z","scope":"database_and_documents","attempt_id":"a"}\n';
  const ends: [string, Parameters<typeof classifyBackupResult>[0]][] = [
    ['stopped by the service', { code: null, timedOut: false, stdout: '', stderr: '' }],
    ['timed out', { code: null, timedOut: true, stdout: '', stderr: '' }],
    ['no ok line', { code: 0, timedOut: false, stdout: '', stderr: '' }],
    ['a failure with a reason', { code: 1, timedOut: false, stdout: '', stderr: '{"event":"backup_failed","reason":"upload-document"}\n' }],
    ['a missing target', { code: 1, timedOut: false, stdout: '', stderr: '{"event":"backup_target_missing","reason":"gone"}\n' }],
    ['a failure without a reason', { code: 7, timedOut: false, stdout: '', stderr: 'boom\n' }],
  ];
  it.each(ends)('is what the shell said, and unknown only when it said nothing: %s', (_how, result) => {
    expect(classifyBackupResult({ ...result, stdout: said + result.stdout }).scope).toBe('database_and_documents');
    expect(classifyBackupResult(result).scope).toBe('unknown');
  });
});

describe('running the shell', () => {
  it('runs the script and returns what it printed', async () => {
    const file = script('ok.sh', 'echo "backup: ok 20261219T170000Z (hourly/x.dump.age)"');
    const result = await spawnChild({ file: BASH, args: [file], timeoutMs: 10_000, env: process.env });
    expect(result.code).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.stdout).toContain('backup: ok');
  });

  it('kills a run that outlives its bound, and says so', async () => {
    const file = script('slow.sh', 'sleep 30');
    const started = Date.now();
    const result = await spawnChild({ file: BASH, args: [file], timeoutMs: 500, env: process.env });
    expect(result.timedOut).toBe(true);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('does not inherit a working directory the service happens to have', async () => {
    const file = script('pwd.sh', 'pwd');
    const result = await spawnChild({ file: BASH, args: [file], timeoutMs: 10_000, env: process.env, cwd: dir });
    expect(result.stdout.trim()).toBe(fs.realpathSync(dir));
  });
});

describe('one tick, end to end', () => {
  it('records a failed run as a failed attempt with the shell\'s reason', async () => {
    const file = script(
      'fail.sh',
      'echo \'{"event":"backup_failed","ts":"20261219T170000Z","reason":"backup-target"}\' >&2\nexit 1',
    );
    const attempt = await runBackup({
      bash: BASH,
      script: file,
      args: [],
      env: process.env,
      timeoutMs: 10_000,
      attemptId: 'attempt-1',
      target: 'D:/clinic-backup',
      now: () => new Date('2026-12-19T17:04:00Z'),
      startedAt: new Date('2026-12-19T17:00:00Z'),
      daily: false,
    });
    expect(attempt.outcome).toBe('failed');
    expect(attempt.reason).toBe('backup-target');
    expect(attempt.exit_code).toBe(1);
    expect(attempt.duration_seconds).toBe(240);
    expect(attempt.finished_at).toBe('2026-12-19T17:04:00.000Z');
  });

  it('passes --daily only when the slot asked for it', async () => {
    const file = script('args.sh', 'printf "%s" "$*"\necho "backup: ok 20261219T170000Z (hourly/x.dump.age)"');
    const daily = await runBackup({
      bash: BASH,
      script: file,
      args: ['--daily'],
      env: process.env,
      timeoutMs: 10_000,
      attemptId: 'attempt-1',
      target: 'D:/clinic-backup',
      now: () => new Date('2026-12-19T02:01:00Z'),
      startedAt: new Date('2026-12-19T02:00:00Z'),
      daily: true,
    });
    expect(daily.outcome).toBe('success');
    expect(daily.daily).toBe(true);
  });

  it('is run through bash, so a shell script stays a shell script', async () => {
    // The script has no shebang here on purpose: if the service executed it directly this would fail on Windows and on a file without +x.
    const file = path.join(dir, 'no-shebang.sh');
    fs.writeFileSync(file, 'echo "backup: ok 20261219T170000Z (hourly/x.dump.age)"\n');
    const attempt = await runBackup({
      bash: BASH,
      script: file,
      args: [],
      env: process.env,
      timeoutMs: 10_000,
      attemptId: 'attempt-1',
      target: 'D:/clinic-backup',
      now: () => new Date('2026-12-19T17:01:00Z'),
      startedAt: new Date('2026-12-19T17:00:00Z'),
      daily: false,
    });
    expect(attempt.outcome).toBe('success');
    expect(execFileSync(BASH, ['-c', 'echo bash-answers']).toString().trim()).toBe('bash-answers');
  });
});
