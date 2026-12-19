/**
 * 079 (WP-06, WP-05 T040): the rehearsal's own pieces, and the recorder it hands its rows to.
 *
 * The rows are asserted against the real `deploy/backup/rehearsal-record.sh` rather than against a string this file happens to produce, because the
 * record is the artefact a clinic keeps: a rehearsal whose output the recorder refuses (or silently renders as NOT MEASURED) has not recorded
 * anything, and that is a property only running the recorder can show.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import { resolveConfig } from '../../src/recovery/config';
import { spawnChild, type SpawnFn } from '../../src/recovery/exec';
import { buildObjectives, newestDump, rehearsalDue, runRehearsal } from '../../src/recovery/rehearsal';
import { emptyState, type Rehearsal } from '../../src/recovery/state';

const RECORDER = path.resolve(__dirname, '../../../deploy/backup/rehearsal-record.sh');
const BASH = process.env.SHELL && fs.existsSync(process.env.SHELL) ? process.env.SHELL : 'bash';

const rehearsal = (over: Partial<Rehearsal> = {}): Rehearsal => ({
  started_at: '2026-12-01T02:00:00.000Z',
  finished_at: '2026-12-01T02:02:00.000Z',
  outcome: 'passed',
  reason: null,
  restore_seconds: 61,
  rpo_seconds: 3600,
  record_path: null,
  ...over,
});

describe('the psql the rehearsal runs', () => {
  it('gives it the connection string last, because anything after the database name is a trailing argument', async () => {
    // `psql <url> -X -q -c <sql>` works where getopt permutes and does nothing where it does not: the Windows build drops the flags, `-c` goes with them,
    // and `CREATE DATABASE` fails in milliseconds with `scratch-database`. This is the same shape that broke the shell four times; here it is asserted on
    // the argv the code builds rather than on the source.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rehearsal-argv-'));
    try {
      const target = path.join(root, 'target');
      fs.mkdirSync(path.join(target, 'hourly'), { recursive: true });
      fs.writeFileSync(path.join(target, 'hourly', '20261219T170000Z.dump.age'), 'ciphertext');
      const config = resolveConfig({
        env: {
          APP_ENV: 'production',
          DATABASE_URL: 'postgresql://clinic_app:a@127.0.0.1:5432/clinic_system',
          DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:b@127.0.0.1:5432/clinic_system',
          // The installation's own shape: Prisma's `?schema=public`, which libpq refuses with `invalid URI query parameter: schema`.
          DATABASE_MIGRATION_URL: 'postgresql://postgres:c@127.0.0.1:5432/clinic_system?schema=public',
          DB_APP_PASSWORD: 'a',
          DB_BYPASS_PASSWORD: 'b',
          DB_STORE_PASSWORD: 'c',
          BACKUP_TARGET_DIR: target,
          BACKUP_AGE_RECIPIENT: 'age1example',
          STORAGE_DRIVER: 'local',
          RECOVERY_KEY_FILE: path.join(root, 'clinic-age.key'),
        },
        bundleRoot: path.join(root, 'bundle'),
        installRoot: path.join(root, 'install'),
        dataRoot: root,
        bashExe: 'bash',
        nodeExe: 'node',
        pgBinDir: path.join(root, 'pgsql', 'bin'),
        hostBinDir: path.join(root, 'bin'),
      });

      const calls: Array<{ file: string; args: string[] }> = [];
      const spawn: SpawnFn = async (input) => {
        calls.push({ file: input.file, args: input.args });
        return { code: 0, timedOut: false, stdout: '', stderr: '' };
      };

      await runRehearsal({ config, env: {}, spawn, now: () => new Date('2026-12-19T21:10:21Z'), log: () => undefined });

      const psqlCalls = calls.filter((call) => call.file.endsWith('psql.exe'));
      expect(psqlCalls.length).toBeGreaterThan(0);
      for (const call of psqlCalls) {
        const last = call.args[call.args.length - 1];
        expect({ url: last.startsWith('postgresql://'), flagsAfter: call.args.slice(0, -1).filter((arg) => arg.startsWith('postgresql://')) }).toEqual({
          url: true,
          flagsAfter: [],
        });
        expect(call.args).toContain('-c');
        expect(call.args).toContain('-w');
        // And no URL a psql child sees still carries Prisma's parameters: libpq refuses them before it connects, which is how the rehearsal died in 90ms.
        expect({ url: last }).toEqual({ url: expect.not.stringContaining('schema=public') });
        expect({ url: last }).toEqual({ url: expect.not.stringContaining('?') });
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('a rehearsal psql refuses', () => {
  it('records what psql said, not just the word scratch-database', async () => {
    // `scratch-database` was a bare word for a failure whose message was `invalid URI query parameter: schema`. The line belongs in the record.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rehearsal-fail-'));
    try {
      const target = path.join(root, 'target');
      fs.mkdirSync(path.join(target, 'hourly'), { recursive: true });
      fs.writeFileSync(path.join(target, 'hourly', '20261219T170000Z.dump.age'), 'ciphertext');
      const config = resolveConfig({
        env: {
          APP_ENV: 'production',
          DATABASE_URL: 'postgresql://clinic_app:a@127.0.0.1:5432/clinic_system',
          DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:b@127.0.0.1:5432/clinic_system',
          DATABASE_MIGRATION_URL: 'postgresql://postgres:c@127.0.0.1:5432/clinic_system',
          DB_APP_PASSWORD: 'a',
          DB_BYPASS_PASSWORD: 'b',
          DB_STORE_PASSWORD: 'c',
          BACKUP_TARGET_DIR: target,
          BACKUP_AGE_RECIPIENT: 'age1example',
          STORAGE_DRIVER: 'local',
          RECOVERY_KEY_FILE: path.join(root, 'clinic-age.key'),
        },
        bundleRoot: path.join(root, 'bundle'),
        installRoot: path.join(root, 'install'),
        dataRoot: root,
        bashExe: 'bash',
        nodeExe: 'node',
        pgBinDir: path.join(root, 'pgsql', 'bin'),
        hostBinDir: path.join(root, 'bin'),
      });
      const spawn: SpawnFn = async (input) =>
        input.file.endsWith('psql.exe')
          ? { code: 1, timedOut: false, stdout: '', stderr: 'psql: error: invalid URI query parameter: "schema"\n' }
          : { code: 0, timedOut: false, stdout: '', stderr: '' };
      const events: Array<{ event: string; fields?: Record<string, unknown> }> = [];

      const result = await runRehearsal({
        config,
        env: {},
        spawn,
        now: () => new Date('2026-12-19T21:10:21Z'),
        log: (event, fields) => events.push({ event, fields }),
      });

      expect(result.reason).toBe('scratch-database');
      expect(result.detail).toContain('invalid URI query parameter');
      expect(events.find((entry) => entry.event === 'rehearsal_failed')?.fields).toMatchObject({ reason: 'scratch-database' });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('when the rehearsal is due', () => {
  it('is due on a machine that has never run one', () => {
    expect(rehearsalDue(emptyState(), new Date('2026-12-19T02:00:00Z'), 30)).toBe(true);
  });

  it('is not due within the window, and is due once the window has passed', () => {
    const state = emptyState();
    state.rehearsal = rehearsal();
    expect(rehearsalDue(state, new Date('2026-12-19T02:00:00Z'), 30)).toBe(false);
    // Thirty days to the minute from 02:02 on the 1st is 02:02 on the 31st; a day later it is due.
    expect(rehearsalDue(state, new Date('2027-01-01T02:00:00Z'), 30)).toBe(true);
  });

  it('treats a record it cannot date as due, rather than as recently done', () => {
    const state = emptyState();
    state.rehearsal = rehearsal({ finished_at: 'not a date' });
    expect(rehearsalDue(state, new Date('2026-12-19T02:00:00Z'), 30)).toBe(true);
  });
});

describe('the newest backup on the clinic\'s disk', () => {
  let dir = '';
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-target-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('is chosen by the timestamp in its name, not by directory order', () => {
    fs.mkdirSync(path.join(dir, 'hourly'));
    for (const name of ['20261219T040000Z.dump.age', '20261219T170000Z.dump.age', '20261219T090000Z.dump.age']) {
      fs.writeFileSync(path.join(dir, 'hourly', name), 'ciphertext');
    }
    // The manifest is in the same directory and is not a dump.
    fs.writeFileSync(path.join(dir, 'hourly', '20261219T180000Z.manifest.json.age'), '{}');
    const newest = newestDump(dir);
    expect(newest?.name).toBe('20261219T170000Z.dump.age');
    expect(newest?.finishedAt.toISOString()).toBe('2026-12-19T17:00:00.000Z');
  });

  it('is nothing when the disk is not there, which is a state rather than an exception', () => {
    expect(newestDump(path.join(dir, 'no-such-disk'))).toBeNull();
    fs.mkdirSync(path.join(dir, 'hourly'));
    expect(newestDump(dir)).toBeNull();
  });
});

describe('the rows the record is made of', () => {
  it('measures what this rehearsal can measure, and judges each row itself', () => {
    const rows = buildObjectives({ rpoSeconds: 1800, restoreSeconds: 61, verified: true, dumpName: '20261219T170000Z.dump.age' });
    const lines = rows.split('\n');
    expect(lines).toHaveLength(4);
    for (const line of lines) expect(line.split('|')).toHaveLength(5);
    expect(lines[0]).toContain('Local healthy RPO|1 hour or less|1800s|PASS');
    expect(lines[1]).toContain('Reference recovery time|4 hours or less|61s|PASS');
  });

  it('fails the rows that failed, and never leaves a verdict empty', () => {
    const rows = buildObjectives({ rpoSeconds: 7200, restoreSeconds: 5 * 3600, verified: false, dumpName: 'x.dump.age' });
    for (const line of rows.split('\n')) expect(line.split('|')[3]).toBe('FAIL');
  });

  it('renders a passing record through the real recorder', async () => {
    const rows = buildObjectives({ rpoSeconds: 1800, restoreSeconds: 61, verified: true, dumpName: '20261219T170000Z.dump.age' });
    const result = await spawnChild({ file: BASH, args: [RECORDER], env: process.env, timeoutMs: 20_000, stdin: `${rows}\n` });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('**Result: PASSED**');
    expect(result.stdout).toContain('Local healthy RPO');
    expect(result.stdout).toContain('Reference recovery time');
    expect(result.stdout).toContain('Missing referenced files');
  });

  it('renders a failing record, and exits non-zero so the service cannot call it passed', async () => {
    const rows = buildObjectives({ rpoSeconds: 7200, restoreSeconds: 61, verified: false, dumpName: '20261219T170000Z.dump.age' });
    const result = await spawnChild({ file: BASH, args: [RECORDER], env: process.env, timeoutMs: 20_000, stdin: `${rows}\n` });
    expect(result.code).toBe(1);
    expect(result.stdout).toContain('**Result: FAILED**');
  });
});
