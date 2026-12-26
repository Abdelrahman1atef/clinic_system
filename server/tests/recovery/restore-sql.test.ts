/**
 * T092 (#600): the one place the restore reads a value out of `psql`.
 *
 * This file exists because the rest of the suite fakes the process, and a fake that returns the value a real `psql` does not return proves nothing about
 * the real one. `psql` prints a table by default - header, rule, value, `(1 row)` - and the restore reads the *last line* of stdout, so without `-A -t`
 * every answer it takes is the footer: the post-swap check read a restored database's mode as "(1 row)", rolled every good restore back, the space check
 * measured nothing, and `databaseExists` answered false for databases that exist. All 184 cases passed while that was true, because the fake handed back
 * the value the module wanted.
 *
 * So the argv is asserted here, and the value handling is exercised with the output a real Windows `psql` produces (a carriage return and all).
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import { resolveConfig, type RecoveryConfig } from '../../src/recovery/config';
import type { ChildResult, SpawnInput } from '../../src/recovery/exec';
import { runRestore, restoreSql, type RestoreDeps, type SqlResult } from '../../src/recovery/restore';

const ARTIFACT = 'hourly/20261223T100000Z.dump.age';
const OWNER_URL = 'postgresql://postgres:secret@127.0.0.1:5432/clinic_system?schema=public&connection_limit=5';

let root = '';
let target = '';
let dataRoot = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-sql-'));
  target = path.join(root, 'clinic-backup');
  dataRoot = path.join(root, 'data');
  fs.mkdirSync(path.join(target, 'hourly'), { recursive: true });
  fs.mkdirSync(path.join(target, 'files'), { recursive: true });
  fs.mkdirSync(dataRoot, { recursive: true });
  fs.writeFileSync(path.join(target, ARTIFACT), 'ciphertext');
  fs.writeFileSync(path.join(target, 'hourly/20261223T100000Z.manifest.json.age'), 'manifest');
  fs.writeFileSync(path.join(root, 'clinic-age.key'), 'key');
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const config = (): RecoveryConfig =>
  resolveConfig({
    env: {
      DATABASE_MIGRATION_URL: OWNER_URL,
      DB_APP_PASSWORD: 'app-password',
      DB_BYPASS_PASSWORD: 'b',
      DB_STORE_PASSWORD: 'c',
      BACKUP_TARGET_DIR: target,
      BACKUP_AGE_RECIPIENT: 'age1example',
      STORAGE_DRIVER: 'local',
      RECOVERY_KEY_FILE: path.join(root, 'clinic-age.key'),
    },
    bundleRoot: path.join(root, 'bundle'),
    installRoot: path.join(root, 'install'),
    dataRoot,
    bashExe: 'bash',
    nodeExe: 'node',
    pgBinDir: path.join(root, 'pg'),
    hostBinDir: path.join(root, 'bin'),
  });

const capture = (answer: ChildResult) => {
  const calls: SpawnInput[] = [];
  const spawn = async (input: SpawnInput): Promise<ChildResult> => {
    calls.push(input);
    return answer;
  };
  return { calls, spawn };
};

describe('the psql the restore reads values with', () => {
  it('asks for unaligned tuples-only output, because every answer it takes is the last line of stdout', async () => {
    const { calls, spawn } = capture({ code: 0, timedOut: false, stdout: 'recovered\n', stderr: '' });
    const sql = restoreSql({ config: config(), env: {}, spawn });
    await sql('SELECT "mode" FROM "installation_states" LIMIT 1', 'app');

    expect(calls).toHaveLength(1);
    const args = calls[0].args;
    // The two flags whose absence turned every good restore into a rollback. `-X` keeps a psqlrc out of it, `-q` keeps the noise out, `-w` makes a
    // password prompt fail instead of hanging until the deadline, and ON_ERROR_STOP makes a failed statement an exit code.
    for (const flag of ['-X', '-q', '-A', '-t', '-w', '-v']) expect(args).toContain(flag);
    expect(args).toContain('ON_ERROR_STOP=1');
    // The statement follows -c and the connection string is the LAST argument: psql takes its options before the database name, and a build whose
    // getopt does not permute (the Windows one) drops everything after it.
    expect(args[args.indexOf('-c') + 1]).toBe('SELECT "mode" FROM "installation_states" LIMIT 1');
    expect(args[args.length - 1]).toMatch(/^postgresql:\/\//);
  });

  it('connects as the owner for the statements that rename, and as the application role for the check that reads', async () => {
    const { calls, spawn } = capture({ code: 0, timedOut: false, stdout: '', stderr: '' });
    const sql = restoreSql({ config: config(), env: {}, spawn });
    await sql('ALTER DATABASE "a" RENAME TO "b"', 'owner');
    await sql('SELECT "mode" FROM "installation_states" LIMIT 1', 'app');

    const owner = new URL(calls[0].args[calls[0].args.length - 1]);
    const app = new URL(calls[1].args[calls[1].args.length - 1]);
    expect(owner.username).toBe('postgres');
    expect(app.username).toBe('clinic_app');
    expect(app.password).toBe('app-password');
    // Prisma's query parameters are not libpq's: every URL in the installation's .env carries them.
    expect(calls[0].args[calls[0].args.length - 1]).not.toContain('schema=');
    expect(calls[0].args[calls[0].args.length - 1]).not.toContain('connection_limit=');
  });

  it('reaches the maintenance database for the statements that cannot be issued from the live one', async () => {
    const { calls, spawn } = capture({ code: 0, timedOut: false, stdout: '', stderr: '' });
    const sql = restoreSql({ config: config(), env: {}, spawn });
    await sql('ALTER DATABASE "clinic_system" WITH ALLOW_CONNECTIONS false', 'maintenance');

    const url = new URL(calls[0].args[calls[0].args.length - 1]);
    // Same server, same credentials, a different database: `ALLOW_CONNECTIONS` and `RENAME` are refused for the database the session is connected to.
    expect(url.username).toBe('postgres');
    expect(url.pathname).toBe('/postgres');
  });

  it('returns what the process printed, without touching it', async () => {
    const { spawn } = capture({ code: 0, timedOut: false, stdout: 'recovered\r\n', stderr: '' });
    const result = await restoreSql({ config: config(), env: {}, spawn })('SELECT 1', 'owner');
    expect(result).toEqual({ code: 0, stdout: 'recovered\r\n', stderr: '' });
  });
});

describe('a value with a Windows carriage return', () => {
  it('is read as the value, so a good restore is not rolled back over a line ending', async () => {
    // The same run as the happy path, with the one difference that matters: psql on Windows writes text mode, so the value ends "\r\n".
    const sqlAnswers = (statement: string): SqlResult => {
      if (/FROM "installation_states"/.test(statement)) return { code: 0, stdout: 'recovered\r\n', stderr: '' };
      if (/pg_terminate_backend/.test(statement)) return { code: 0, stdout: '2\r\n', stderr: '' };
      if (/pg_database_size/.test(statement)) return { code: 0, stdout: '1048576\r\n', stderr: '' };
      if (/data_directory/.test(statement)) return { code: 0, stdout: '/pgdata\r\n', stderr: '' };
      return { code: 0, stdout: '', stderr: '' };
    };
    const deps: RestoreDeps = {
      config: config(),
      env: {},
      spawn: async () => ({ code: 0, timedOut: false, stdout: 'restore: done in 3s\r\n', stderr: '' }),
      sql: async (statement) => sqlAnswers(statement),
      now: () => new Date('2026-12-25T21:00:00Z'),
      log: () => undefined,
      apiReady: async () => true,
      freeBytes: () => 100 * 1024 * 1024 * 1024,
      newId: () => 'restore-crlf',
    };

    const { record } = await runRestore(deps, { request_id: 'req-crlf', artifact: ARTIFACT, operator: 'Dr. Sami', reason: 'restore', requested_by: 'user-1', point_in_time: '2026-12-23T10:00:00Z' });
    expect(record.phase).toBe('completed');
    expect(record.steps.map((entry) => entry.name)).toContain('verified');
  });
});
