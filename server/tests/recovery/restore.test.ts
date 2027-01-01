/**
 * T092 (#600): the restore's own state machine, without a database, a Windows machine or a backup disk.
 *
 * What is asserted here is the part that decides whether a clinic keeps its records: that nothing is replaced before the archive has been restored
 * and verified, that the journal says which renames have happened before each one is attempted, that a failure after the swap puts the previous
 * database back, and that a journal left by a process that died is resolved by the next one rather than guessed at.
 *
 * `psql` and the shell are faked - `restore.sh` and `restore-documents.sh` have their own tests, and the real thing needs a live PostgreSQL and a
 * Windows installation, which is exactly what this file cannot provide.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import { resolveConfig, type RecoveryConfig } from '../../src/recovery/config';
import type { ChildResult, SpawnInput } from '../../src/recovery/exec';
import {
  ARTIFACT_PATTERN,
  backupVersionOf,
  countDocumentsSince,
  installedMigrations,
  schemaStepInvocation,
  listRecords,
  pointInTimeOf,
  preflight,
  readJournal,
  resolveInterrupted,
  restoreInProgress,
  restoreSql,
  restoreJournalPath,
  resumePlan,
  runRestore,
  viewOf,
  withDatabase,
  writeJournal,
  type RestoreDeps,
  type RestoreRecord,
  type SqlResult,
} from '../../src/recovery/restore';

const ARTIFACT = 'hourly/20261223T100000Z.dump.age';
const OWNER_URL = 'postgresql://postgres:secret@127.0.0.1:5432/clinic_system?schema=public';

let root = '';
let target = '';
let dataRoot = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-restore-'));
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

const config = (over: Record<string, string> = {}): RecoveryConfig =>
  resolveConfig({
    env: {
      DATABASE_MIGRATION_URL: OWNER_URL,
      DATABASE_URL: 'postgresql://clinic_app:a@127.0.0.1:5432/clinic_system',
      DB_APP_PASSWORD: 'a',
      DB_BYPASS_PASSWORD: 'b',
      DB_STORE_PASSWORD: 'c',
      BACKUP_TARGET_DIR: target,
      BACKUP_AGE_RECIPIENT: 'age1example',
      STORAGE_DRIVER: 'local',
      RECOVERY_KEY_FILE: path.join(root, 'clinic-age.key'),
      ...over,
    },
    bundleRoot: path.join(root, 'bundle'),
    installRoot: path.join(root, 'install'),
    dataRoot,
    bashExe: 'bash',
    nodeExe: 'node',
    pgBinDir: path.join(root, 'pg'),
    hostBinDir: path.join(root, 'bin'),
  });

interface Harness {
  deps: RestoreDeps;
  /** The config the deps were built from, so a case can read the journal from disk the way another process would. */
  config: RecoveryConfig;
  sql: Array<{ statement: string; role: 'owner' | 'app' | 'maintenance'; journalAtCall: RestoreRecord | null }>;
  children: SpawnInput[];
  writerCalls: string[];
  journalDuring: (step: string) => RestoreRecord | null;
}

const sqlAnswer = (statement: string, override?: (statement: string) => SqlResult | undefined): SqlResult => {
  const forced = override ? override(statement) : undefined;
  if (forced) return forced;
  if (/FROM "installation_states"/.test(statement)) return { code: 0, stdout: 'recovered\n', stderr: '' };
  if (/pg_terminate_backend/.test(statement)) return { code: 0, stdout: '2\n', stderr: '' };
  return { code: 0, stdout: '', stderr: '' };
};

const harness = (options: {
  over?: Record<string, string>;
  sql?: (statement: string) => SqlResult | undefined;
  child?: (input: SpawnInput) => ChildResult | undefined;
  apiReady?: boolean | null;
  freeBytes?: (target: string) => number | null;
  /** The databases the fake server actually has, so a resume can be asked what is really there rather than what the journal last wrote. */
  databases?: string[];
  /** #1034: the clinic's processes. Every call is recorded in `writerCalls` so a case can assert the order against the statements. */
  stopWriters?: { ok: true } | { ok: false; detail: string };
  /** `spawnChild` rejects when the child cannot be started, so `writers.stop()` can reject rather than answer. */
  stopWritersThrows?: string;
  startWriters?: { ok: true } | { ok: false; detail: string };
} = {}): Harness => {
  const conf = config(options.over ?? {});
  const sql: Harness['sql'] = [];
  const children: SpawnInput[] = [];
  const writerCalls: string[] = [];
  const deps: RestoreDeps = {
    config: conf,
    env: {},
    spawn: async (input) => {
      children.push(input);
      const forced = options.child ? options.child(input) : undefined;
      if (forced) return forced;
      // The pre-restore backup is `backup.sh`, and its own ok line is what makes a run a success - an exit 0 without it is `no-ok-line`.
      if (String(input.args[0] ?? '').endsWith('backup.sh')) return { code: 0, timedOut: false, stdout: 'backup: ok 20261225T210000Z (hourly/20261225T210000Z.dump.age)\n', stderr: '' };
      return { code: 0, timedOut: false, stdout: 'restore: done in 3s\n', stderr: '' };
    },
    sql: async (statement, role) => {
      sql.push({ statement, role, journalAtCall: readJournal(conf).record });
      const forced = options.sql ? options.sql(statement) : undefined;
      if (forced) return forced;
      const asked = /SELECT 1 FROM pg_database WHERE datname = '([^']+)'/.exec(statement);
      if (asked) return { code: 0, stdout: (options.databases ?? []).includes(asked[1]) ? '1\n' : '', stderr: '' };
      return sqlAnswer(statement);
    },
    now: () => new Date('2026-12-25T21:00:00Z'),
    log: () => undefined,
    apiReady: async () => (options.apiReady === undefined ? true : options.apiReady),
    freeBytes: options.freeBytes,
    newId: () => 'restore-0001',
    // #1034: present in every case, because a caller that omits it gets the old behaviour and these cases are about the new one.
    writers: {
      stop: async () => {
        writerCalls.push('stop');
        if (options.stopWritersThrows !== undefined) throw new Error(options.stopWritersThrows);
        return options.stopWriters ?? { ok: true };
      },
      start: async () => {
        writerCalls.push('start');
        return options.startWriters ?? { ok: true };
      },
    },
  };
  return {
    deps,
    config: conf,
    sql,
    children,
    writerCalls,
    journalDuring: (step) => sql.find((entry) => entry.statement.includes(step))?.journalAtCall ?? null,
  };
};

const input = { request_id: 'req-1', artifact: ARTIFACT, operator: 'Dr. Sami', reason: 'the database would not start', requested_by: 'user-1', point_in_time: '2026-12-23T10:00:00Z' };

describe('the archive a restore may name', () => {
  it('accepts the two directories the backup writes and a dump name, and nothing else', () => {
    expect(ARTIFACT_PATTERN.test('hourly/20261223T100000Z.dump.age')).toBe(true);
    expect(ARTIFACT_PATTERN.test('daily/20261223T100000Z.dump.age')).toBe(true);
    for (const bad of ['hourly/../../etc/passwd', 'hourly/20261223T100000Z.manifest.json.age', '20261223T100000Z.dump.age', 'hourly/20261223.dump.age']) {
      expect(ARTIFACT_PATTERN.test(bad)).toBe(false);
    }
  });

  it('reads the point in time out of the archive name, in UTC', () => {
    expect(pointInTimeOf(ARTIFACT)?.toISOString()).toBe('2026-12-23T10:00:00.000Z');
    expect(pointInTimeOf('hourly/nonsense.dump.age')).toBeNull();
  });
});

describe('a restore that works', () => {
  it('verifies the archive before it renames anything, and leaves the previous database aside', async () => {
    fs.mkdirSync(path.join(dataRoot, 'Uploads'), { recursive: true });
    fs.writeFileSync(path.join(dataRoot, 'Uploads', 'after-the-backup.pdf'), 'patient data');
    const run = harness();
    const { record, recordPath } = await runRestore(run.deps, input);

    expect(record.phase).toBe('completed');
    expect(record.outcome).toBe('completed');
    expect(fs.existsSync(recordPath)).toBe(true);
    // The journal is the record now; the working copy is gone, so the next restore starts from nothing.
    expect(fs.existsSync(restoreJournalPath(run.deps.config))).toBe(false);

    const statements = run.sql.map((entry) => entry.statement);
    const create = statements.findIndex((s) => /^CREATE DATABASE "clinic_restore_/.test(s));
    const renameAside = statements.findIndex((s) => /RENAME TO "clinic_system__pre_restore_/.test(s));
    expect(create).toBeGreaterThanOrEqual(0);
    // The rename of the live database comes after the archive was restored and verified, which is the whole order of the design.
    expect(record.steps.map((s) => s.name).indexOf('restored-and-verified')).toBeLessThan(record.steps.map((s) => s.name).indexOf('live-renamed-aside'));
    expect(renameAside).toBeGreaterThan(statements.findIndex((s) => /ALLOW_CONNECTIONS false/.test(s)));
    // The restored copy takes the live name, and connections are allowed again on it.
    expect(statements).toContain('ALTER DATABASE "clinic_restore_20261225t210000z" RENAME TO "clinic_system"');
    // Connections are allowed again on the live name, and only after the restored copy took it.
    expect(statements.indexOf('ALTER DATABASE "clinic_system" WITH ALLOW_CONNECTIONS true')).toBeGreaterThan(
      statements.indexOf('ALTER DATABASE "clinic_restore_20261225t210000z" RENAME TO "clinic_system"'),
    );

    // The clinic's own documents are moved aside, not deleted, and the staged ones take their place.
    expect(record.names.aside_uploads_dir).toMatch(/Uploads\.pre-restore-20261225t210000z$/);
    expect(fs.existsSync(record.names.uploads_dir)).toBe(true);
    expect(fs.existsSync(record.names.aside_uploads_dir)).toBe(true);
  });

  it('names the staging directory when it cannot be made, because the shell said only Permission denied', async () => {
    // Run 51983285715, stage 7: the record said `restore-documents: cannot create the destination /c/ProgramData/Kelancare/Recovery/restore/
    // 20261226t174533z-documents` - the right path, and no reason. The directory is made here first, in Node, so the next run gets this side's error
    // (with its code) rather than the shell's bare one, and the reason is its own so it cannot be mistaken for a documents failure.
    // A file where this restore's staging directory belongs, so the journal (which lives beside it) still writes and only the staging mkdir fails.
    fs.mkdirSync(path.join(dataRoot, 'Recovery', 'restore'), { recursive: true });
    fs.writeFileSync(path.join(dataRoot, 'Recovery', 'restore', '20261225t210000z-documents'), 'a file where the staging directory should be\n');
    const run = harness();
    const { record } = await runRestore(run.deps, input);

    expect(record.phase).toBe('failed');
    expect(record.reason_code).toBe('staging');
    expect(record.detail).toContain(path.join(dataRoot, 'Recovery', 'restore'));
    // And the script was never asked to make a directory this side already knows it cannot make.
    expect(run.children.filter((child) => (child.args ?? []).some((arg) => String(arg).includes('restore-documents')))).toHaveLength(0);
  });

  it('unfreezes the copy it keeps, so the way back is a database and not a file', async () => {
    // The freeze travels with the database it was set on: without this the aside copy answers "not currently accepting connections", which a real
    // server did. The way back has to be readable by whoever needs it.
    const run = harness();
    const { record } = await runRestore(run.deps, input);
    const statements = run.sql.map((entry) => entry.statement);
    expect(statements).toContain(`ALTER DATABASE "${record.names.aside_database}" WITH ALLOW_CONNECTIONS true`);
    // And every statement that freezes or renames goes through the maintenance connection: PostgreSQL refuses both on the database the session is
    // connected to, which is the defect a real server found.
    const renames = run.sql.filter((entry) => /ALLOW_CONNECTIONS|RENAME TO/.test(entry.statement));
    expect(renames.every((entry) => entry.role === 'maintenance')).toBe(true);
  });

  it('records who asked, from which backup, and what it covered', async () => {
    const run = harness();
    const { record } = await runRestore(run.deps, input);
    expect(record.operator).toBe('Dr. Sami');
    expect(record.requested_by).toBe('user-1');
    expect(record.artifact).toBe(ARTIFACT);
    expect(record.point_in_time).toBe('2026-12-23T10:00:00.000Z');
    expect(record.reason).toBe('the database would not start');
    const view = viewOf(record);
    expect(view.in_progress).toBe(false);
    expect(view.aside_database).toMatch(/^clinic_system__pre_restore_/);
    // Filed under its own id, which is what a screen and a support call both name.
    expect(listRecords(run.deps.config)).toHaveLength(1);
    expect(listRecords(run.deps.config)[0].restore_id).toBe('restore-0001');
  });

  it('writes the journal before each rename, so a crash between two of them is resolvable', async () => {
    const run = harness();
    await runRestore(run.deps, input);
    const beforeAside = run.sql.find((entry) => /RENAME TO "clinic_system__pre_restore_/.test(entry.statement));
    expect(beforeAside?.journalAtCall?.phase).toBe('swapping');
    expect(beforeAside?.journalAtCall?.steps.map((s) => s.name)).toContain('live-connections-closed');
    const beforeIntoPlace = run.sql.find((entry) => /RENAME TO "clinic_system"/.test(entry.statement));
    expect(beforeIntoPlace?.journalAtCall?.steps.map((s) => s.name)).toContain('live-renamed-aside');
  });

  it('takes a backup of the data as it is now before it replaces anything, and records it', async () => {
    const run = harness();
    const { record } = await runRestore(run.deps, input);

    expect(record.pre_restore_backup?.outcome).toBe('success');
    expect(record.pre_restore_backup?.attempt_id).toMatch(/[0-9a-f-]{36}/);
    // It runs after the archive was proved and before the first rename: the point is to archive the data the swap is about to move aside.
    const names = record.steps.map((entry) => entry.name);
    expect(names.indexOf('pre-restore-backup')).toBeGreaterThan(names.indexOf('restored-and-verified'));
    expect(names.indexOf('pre-restore-backup')).toBeLessThan(names.indexOf('live-renamed-aside'));
    expect(run.children.some((child) => String(child.args[0] ?? '').endsWith('backup.sh'))).toBe(true);
  });

  it('names the folder permission when the documents cannot be renamed aside, because no open file causes that error', async () => {
    // Run 52006359251: `documents-aside` failed with `EPERM` renaming `C:\ProgramData\Kelancare\Uploads`, and the record's next step told the reader to
    // close an open file. The cause was the ACL - NTFS wants DELETE on a directory to rename it, and the service is granted read - so the advice sent
    // someone to look at the one thing that was not the problem. The fixture makes the rename fail the way a permission does: the destination name is
    // already taken by a directory.
    const run = harness();
    // A non-empty directory where the aside copy has to go: the rename cannot take the name, which is the shape a refused rename has here. (Linux
    // replaces an empty one, Windows refuses both, and this case asserts the record rather than the platform's message.)
    fs.mkdirSync(path.join(dataRoot, 'Uploads'), { recursive: true });
    const taken = `${path.join(dataRoot, 'Uploads')}.pre-restore-20261225t210000z`;
    fs.mkdirSync(taken, { recursive: true });
    fs.writeFileSync(path.join(taken, 'already-here.txt'), 'not empty\n');
    const { record } = await runRestore(run.deps, input);

    expect(record.outcome).toBe('failed');
    expect(record.reason_code).toBe('documents-aside');
    expect(record.next_step).toMatch(/not allowed to rename the Uploads folder/i);
    expect(record.next_step).toMatch(/rolled back/i);
    // No cause it cannot prove, and no remedy: the first version of this text said "close an open file", and the second would have committed a shipped
    // string to a design the owner has not chosen yet. Neither belongs in a record someone reads after a failed restore.
    expect(record.next_step).not.toMatch(/open file/i);
    expect(record.next_step).not.toMatch(/icacls|has to be fixed/i);
    // And the clinic was not changed: the database was put back.
    expect(record.steps.map((entry) => entry.name)).toContain('rolled-back-database');
  });

  it('writes the attempt before the backup runs, so a process killed mid-backup leaves a record that it started', async () => {
    // The case with no record was the one that mattered most: a process killed while `backup.sh` ran. What such a process leaves on disk is the journal
    // as it stood at the instant the child was spawned, so that is what this reads - `readJournal` from the file, as a later process would, not the
    // object in memory.
    // An array rather than a `let`: the journal is read inside the spawn callback, and a variable assigned only there is narrowed to its initial `null`
    // by the compiler, which then calls the reads below dead code. The array says "written during the run, read after it" without a cast.
    const atSpawn: Array<ReturnType<typeof readJournal>> = [];
    const run = harness({
      child: (child) => {
        if (!String(child.args[0] ?? '').endsWith('backup.sh')) return undefined;
        atSpawn.push(readJournal(run.config));
        return { code: 0, timedOut: false, stdout: 'backup: ok 20261225T210000Z (hourly/20261225T210000Z.dump.age)\n', stderr: '' };
      },
    });
    const { record } = await runRestore(run.deps, input);

    expect(atSpawn).toHaveLength(1);
    // Started and not finished: the attempt is there, with no result and no finish time.
    expect(atSpawn[0]?.record?.pre_restore_backup).toMatchObject({ outcome: 'running', finished_at: null, started_at: '2026-12-25T21:00:00.000Z' });
    expect(atSpawn[0]?.record?.pre_restore_backup?.attempt_id).toMatch(/[0-9a-f-]{36}/);
    // The same attempt is the one the finished record names, so a reader can join the two rather than guess.
    expect(atSpawn[0]?.record?.pre_restore_backup?.attempt_id).toBe(record.pre_restore_backup?.attempt_id);
    expect(record.pre_restore_backup?.outcome).toBe('success');
    expect(record.pre_restore_backup?.finished_at).toBe('2026-12-25T21:00:00.000Z');
  });

  it('does not refuse the restore when that backup fails, and says so in the record', async () => {
    // A clinic restores because its data is in trouble; a backup that cannot be taken is a fact to record, not a reason to abandon the restore.
    const run = harness({ child: (child) => (String(child.args[0] ?? '').endsWith('backup.sh') ? { code: 1, timedOut: false, stdout: '', stderr: '{"event":"backup_failed","reason":"backup-target"}\n' } : undefined) });
    const { record } = await runRestore(run.deps, input);

    expect(record.phase).toBe('completed');
    expect(record.pre_restore_backup?.outcome).toBe('failed');
    expect(record.pre_restore_backup?.reason).toBe('backup-target');
  });

  it('gives the directory that takes the name the permissions of the one that left it, and will not call the swap done when it cannot', async () => {
    // Run 52097131589: the restore completed, and the clinic could not save a document afterwards - `/health/ready` answered `failing:["storage"]` for
    // three minutes because the staged directory carried Recovery's entries and not the installation's `Uploads` set. The swap now copies the DACL from
    // the directory it renamed aside, and a copy that does not land is a failed restore with its own reason rather than a completed one.
    const run = harness();
    const { record } = await runRestore(run.deps, input);
    const acl = run.children.find((child) => child.file === 'powershell.exe');
    expect(acl).toBeDefined();
    const command = String(acl?.args.join(' '));
    expect(command).toContain(record.names.aside_uploads_dir);
    expect(command).toContain(record.names.uploads_dir);
    expect(record.steps.map((entry) => entry.name)).toContain('documents-permissions');

    const refused = harness({
      child: (child) =>
        child.file === 'powershell.exe' ? { code: 3, timedOut: false, stdout: '', stderr: 'the DACL did not land on the directory that took the name\n' } : undefined,
    });
    const failed = await runRestore(refused.deps, input);
    expect(failed.record.reason_code).toBe('documents-acl');
    expect(failed.record.detail).toContain('did not land');
    // Not recorded as swapped: the documents are in place and the clinic cannot write them, which is not the same fact.
    expect(failed.record.steps.map((entry) => entry.name)).not.toContain('documents-swapped');
  });

  it('counts the documents that arrived after the backup, before they are moved aside', async () => {
    const uploads = path.join(dataRoot, 'Uploads');
    fs.mkdirSync(path.join(uploads, '2026'), { recursive: true });
    fs.writeFileSync(path.join(uploads, '2026', 'old.pdf'), 'old');
    fs.writeFileSync(path.join(uploads, '2026', 'new.pdf'), 'new');
    const long_ago = new Date('2026-12-23T10:00:00Z');
    fs.utimesSync(path.join(uploads, '2026', 'old.pdf'), long_ago, long_ago);
    fs.utimesSync(path.join(uploads, '2026', 'new.pdf'), new Date('2026-12-25T10:00:00Z'), new Date('2026-12-25T10:00:00Z'));

    expect(countDocumentsSince(uploads, long_ago)).toBe(1);
    const run = harness();
    const { record } = await runRestore(run.deps, input);
    expect(record.documents_since_backup).toBe(1);
  });
});

describe('a restore that must not touch the clinic', () => {
  it('refuses without the key media, and creates nothing', async () => {
    const run = harness({ over: { RECOVERY_KEY_FILE: path.join(root, 'not-plugged-in.key') } });
    const { record } = await runRestore(run.deps, input);
    expect(record.phase).toBe('failed');
    expect(record.reason_code).toBe('key-absent');
    expect(record.next_step).toContain('key media');
    expect(run.sql).toHaveLength(0);
    expect(run.children).toHaveLength(0);
  });

  it('refuses an archive that is not on the disk', async () => {
    const run = harness();
    const { record } = await runRestore(run.deps, { ...input, artifact: 'hourly/20261224T100000Z.dump.age' });
    expect(record.reason_code).toBe('backup-missing');
    expect(run.sql).toHaveLength(0);
  });

  it('refuses a backup with no manifest, because it cannot be proved', async () => {
    fs.rmSync(path.join(target, 'hourly/20261223T100000Z.manifest.json.age'));
    const run = harness();
    const { record } = await runRestore(run.deps, input);
    expect(record.reason_code).toBe('manifest-missing');
    expect(run.sql).toHaveLength(0);
  });

  it('refuses before starting when PostgreSQL has no room for the second copy', async () => {
    const run = harness({
      sql: (statement) => {
        if (/pg_database_size/.test(statement)) return { code: 0, stdout: '10737418240\n', stderr: '' }; // 10 GB live
        if (/data_directory/.test(statement)) return { code: 0, stdout: '/pgdata\n', stderr: '' };
        return undefined;
      },
      freeBytes: (target) => (target === '/pgdata' ? 1024 * 1024 * 1024 : 100 * 1024 * 1024 * 1024),
    });
    const { record } = await runRestore(run.deps, input);
    expect(record.phase).toBe('failed');
    expect(record.reason_code).toBe('insufficient-space');
    expect(record.next_step).toContain('Nothing has been changed');
    expect(record.space?.database_free_bytes).toBe(1024 * 1024 * 1024);
    // Refused before the scratch database exists, so no copy was ever written.
    expect(run.sql.some((entry) => /^CREATE DATABASE/.test(entry.statement))).toBe(false);
    expect(run.children).toHaveLength(0);
  });

  it('refuses before starting when the data disk has no room for the staged documents', async () => {
    fs.writeFileSync(path.join(target, 'files', 'big.bin'), Buffer.alloc(2 * 1024 * 1024));
    const run = harness({
      sql: (statement) => {
        if (/pg_database_size/.test(statement)) return { code: 0, stdout: '1048576\n', stderr: '' };
        if (/data_directory/.test(statement)) return { code: 0, stdout: '/pgdata\n', stderr: '' };
        return undefined;
      },
      freeBytes: (path) => (path === '/pgdata' ? 100 * 1024 * 1024 * 1024 : 1024 * 1024),
    });
    const { record } = await runRestore(run.deps, input);
    expect(record.reason_code).toBe('insufficient-space');
    expect(record.detail).toContain('documents need about');
    expect(run.sql.some((entry) => /^CREATE DATABASE/.test(entry.statement))).toBe(false);
  });

  it('records that the disk would not answer, and still refuses to claim it checked', async () => {
    const run = harness({
      sql: (statement) => {
        if (/pg_database_size/.test(statement)) return { code: 0, stdout: '1048576\n', stderr: '' };
        if (/data_directory/.test(statement)) return { code: 0, stdout: '/pgdata\n', stderr: '' };
        return undefined;
      },
      freeBytes: () => null,
    });
    const { record } = await runRestore(run.deps, input);
    expect(record.phase).toBe('completed');
    expect(record.space?.sufficient).toBeNull();
    expect(record.space?.database_free_bytes).toBeNull();
  });

  it('changes nothing when the archive fails to verify', async () => {
    const run = harness({
      child: (child) => (child.args[0]?.endsWith('restore.sh') ? { code: 1, timedOut: false, stdout: '', stderr: 'restore: verify-restore failed\n' } : undefined),
    });
    const { record } = await runRestore(run.deps, input);
    expect(record.phase).toBe('failed');
    expect(record.reason_code).toBe('verify-restore');
    expect(record.detail).toContain('verify-restore failed');
    // The scratch database is dropped, and no rename of the live database was ever attempted.
    expect(run.sql.some((entry) => /DROP DATABASE IF EXISTS/.test(entry.statement))).toBe(true);
    expect(run.sql.some((entry) => /RENAME TO/.test(entry.statement))).toBe(false);
    expect(fs.existsSync(path.join(dataRoot, 'Uploads'))).toBe(false);
  });

  it('puts the previous database back when the swap fails half way', async () => {
    const run = harness({
      sql: (statement) => (/RENAME TO "clinic_system__pre_restore_/.test(statement) ? { code: 1, stdout: '', stderr: 'ERROR: database is being accessed by other users\n' } : undefined),
    });
    const { record } = await runRestore(run.deps, input);
    expect(record.phase).toBe('failed');
    expect(record.reason_code).toBe('rename-aside');
    // The freeze is lifted, so the clinic's own database is writable again, and nothing was renamed.
    const statements = run.sql.map((entry) => entry.statement);
    // The freeze is lifted again after the rename that failed, so the clinic's own database is writable and was never renamed.
    expect(statements.indexOf('ALTER DATABASE "clinic_system" WITH ALLOW_CONNECTIONS true')).toBeGreaterThan(
      statements.indexOf('ALTER DATABASE "clinic_system" WITH ALLOW_CONNECTIONS false'),
    );
    expect(statements.some((s) => /RENAME TO "clinic_system"/.test(s))).toBe(false);
  });

  it('rolls back when the restored copy does not answer as the application role', async () => {
    const run = harness({ sql: (statement) => (/FROM "installation_states"/.test(statement) ? { code: 1, stdout: '', stderr: 'FATAL: password authentication failed\n' } : undefined) });
    const { record } = await runRestore(run.deps, input);
    expect(record.phase).toBe('rolled-back');
    expect(record.outcome).toBe('rolled-back');
    expect(record.reason_code).toBe('app-role');
    // The restore's copy is kept as evidence, and the previous database takes the live name back.
    const statements = run.sql.map((entry) => entry.statement);
    expect(statements.some((s) => /RENAME TO "clinic_system__failed_restore_/.test(s))).toBe(true);
    expect(statements.some((s) => /RENAME TO "clinic_system"/.test(s))).toBe(true);
    // This fixture has no `Uploads`, so the line below would pass whether the documents were moved or not. The case after it is the one that can tell.
    expect(fs.existsSync(record.names.aside_uploads_dir)).toBe(false);
  });

  it("rolls the database back and leaves the clinic's own documents aside, saying where they are", async () => {
    // #905: the rollback puts the database back and does not move the documents, because the recovery account cannot rename a directory it did not
    // create. A record that read "put back as it was" over this state would be the lie the whole change exists to remove.
    fs.mkdirSync(path.join(dataRoot, 'Uploads'), { recursive: true });
    fs.writeFileSync(path.join(dataRoot, 'Uploads', 'clinic-own.pdf'), 'patient data from before the restore');
    const run = harness({ sql: (statement) => (/FROM "installation_states"/.test(statement) ? { code: 1, stdout: '', stderr: 'FATAL: password authentication failed\n' } : undefined) });
    const { record } = await runRestore(run.deps, input);

    expect(record.phase).toBe('rolled-back');
    // The clinic's own document is still in the aside folder, untouched, and the live directory was not renamed a second time.
    expect(fs.existsSync(path.join(record.names.aside_uploads_dir, 'clinic-own.pdf'))).toBe(true);
    expect(fs.existsSync(record.names.uploads_dir)).toBe(true);
    expect(fs.existsSync(`${record.names.uploads_dir}.failed-restore-20261225t210000z`)).toBe(false);
    // The step carries the path, and the record and the view agree about it.
    const step = record.steps.find((entry) => entry.name === 'rolled-back-documents');
    expect(step?.detail).toContain(record.names.aside_uploads_dir);
    expect(viewOf(record).documents_left_aside).toBe(record.names.aside_uploads_dir);
    // The sentence the card renders says the database came back and the documents did not, and names the folder.
    expect(record.next_step).toContain('database is back');
    expect(record.next_step).toContain(record.names.aside_uploads_dir);
    expect(record.next_step).not.toContain('put back as it was');
  });

  it('does not claim the documents were put back when the swap cannot put them back', async () => {
    // The other branch that used to lie: the second rename of the swap fails, the move back is attempted, and it fails too - so there is no live
    // `Uploads` at all. The message must say that, not "the clinic's own documents were put back".
    fs.mkdirSync(path.join(dataRoot, 'Uploads'), { recursive: true });
    fs.writeFileSync(path.join(dataRoot, 'Uploads', 'clinic-own.pdf'), 'patient data from before the restore');
    const run = harness();
    const uploads = run.deps.config.uploadsDir;
    const real = fs.renameSync.bind(fs);
    const spy = jest.spyOn(fs, 'renameSync').mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (String(to) === uploads) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
      return real(from, to);
    }) as typeof fs.renameSync);
    try {
      const { record } = await runRestore(run.deps, input);
      expect(record.reason_code).toBe('documents-into-place');
      expect(fs.existsSync(uploads)).toBe(false);
      expect(record.next_step).toContain('NOT put back');
      expect(record.next_step).toContain(record.names.aside_uploads_dir);
    } finally {
      spy.mockRestore();
    }
  });

  it('says the documents were put back when the move back does succeed', async () => {
    // One message, two outcomes, both true: when the account can rename the aside copy back, the sentence says so.
    fs.mkdirSync(path.join(dataRoot, 'Uploads'), { recursive: true });
    fs.writeFileSync(path.join(dataRoot, 'Uploads', 'clinic-own.pdf'), 'patient data from before the restore');
    const run = harness();
    const real = fs.renameSync.bind(fs);
    const spy = jest.spyOn(fs, 'renameSync').mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (String(from).endsWith('-documents')) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
      return real(from, to);
    }) as typeof fs.renameSync);
    try {
      const { record } = await runRestore(run.deps, input);
      expect(record.reason_code).toBe('documents-into-place');
      expect(fs.existsSync(path.join(record.names.uploads_dir, 'clinic-own.pdf'))).toBe(true);
      expect(record.next_step).toContain('were put back');
      expect(record.next_step).not.toContain('NOT put back');
    } finally {
      spy.mockRestore();
    }
  });

  it('does not roll back a restore whose data is verified but whose activation failed', async () => {
    const run = harness({
      child: (child) => (child.args[0]?.endsWith('recovery-activate.js') ? { code: 1, timedOut: false, stdout: '', stderr: 'recovery-activate: this installation is not in recovery mode\n' } : undefined),
    });
    const { record } = await runRestore(run.deps, input);
    expect(record.phase).toBe('failed');
    expect(record.reason_code).toBe('activation');
    // Verified data is not thrown away for a step that can be run again: the record names what is left to do.
    expect(record.next_step).toContain('read-only');
    expect(run.sql.some((entry) => /RENAME TO "clinic_system__failed_restore_/.test(entry.statement))).toBe(false);
  });
});

describe('a journal left by a process that died', () => {
  const recordAt = (steps: RestoreRecord['steps'], phase: RestoreRecord['phase']): RestoreRecord => ({
    version: 1,
    restore_id: 'restore-dead',
    request_id: 'req-dead',
    artifact: ARTIFACT,
    point_in_time: '2026-12-23T10:00:00.000Z',
    operator: 'Dr. Sami',
    reason: 'restore',
    requested_by: null,
    started_at: '2026-12-25T20:00:00.000Z',
    finished_at: null,
    phase,
    outcome: null,
    reason_code: null,
    detail: null,
    next_step: null,
    names: {
      live_database: 'clinic_system',
      aside_database: 'clinic_system__pre_restore_20261225t200000z',
      scratch_database: 'clinic_restore_20261225t200000z',
      uploads_dir: path.join(dataRoot, 'Uploads'),
      aside_uploads_dir: `${path.join(dataRoot, 'Uploads')}.pre-restore-20261225t200000z`,
      staging_dir: path.join(dataRoot, 'Recovery', 'restore', '20261225t200000z-documents'),
    },
    steps,
    documents_since_backup: null,
    api_ready: null,
    space: null,
    pre_restore_backup: null,
  });
  const at = (name: RestoreRecord['steps'][number]['name']): RestoreRecord['steps'][number] => ({ name, at: '2026-12-25T20:00:01.000Z', detail: null });

  it('plans to roll back when the swap started before the archive was verified', () => {
    expect(resumePlan(recordAt([at('scratch-created'), at('live-connections-closed'), at('live-renamed-aside')], 'swapping'))).toBe('roll-back');
  });

  it('plans to roll forward when the archive was verified and only renames remain', () => {
    expect(resumePlan(recordAt([at('restored-and-verified'), at('live-renamed-aside')], 'swapping'))).toBe('roll-forward');
    expect(resumePlan(recordAt([at('restored-and-verified'), at('live-renamed-aside'), at('scratch-renamed-into-place')], 'swapped'))).toBe('roll-forward');
  });

  it('plans to clean up when nothing was replaced', () => {
    expect(resumePlan(recordAt([at('scratch-created')], 'staging'))).toBe('clean-up');
    expect(resumePlan(recordAt([at('activated')], 'completed'))).toBe('clean-up');
  });

  it('completes a restore that died between the two renames', async () => {
    const run = harness();
    fs.mkdirSync(path.join(dataRoot, 'Recovery', 'restore'), { recursive: true });
    fs.mkdirSync(path.join(dataRoot, 'Uploads'), { recursive: true });
    fs.mkdirSync(path.join(dataRoot, 'Recovery', 'restore', '20261225t200000z-documents'), { recursive: true });
    writeJournal(run.deps.config, recordAt([at('restored-and-verified'), at('live-connections-closed'), at('live-renamed-aside')], 'swapping'));

    expect(restoreInProgress(run.deps.config)).toBe(true);
    const outcome = await resolveInterrupted(run.deps);
    expect(outcome?.record.phase).toBe('completed');
    const statements = run.sql.map((entry) => entry.statement);
    // The live name is free after the crash, so the verified copy takes it - the person's restore is finished rather than abandoned.
    expect(statements.some((s) => /RENAME TO "clinic_system"/.test(s))).toBe(true);
    expect(restoreInProgress(run.deps.config)).toBe(false);
  });

  it('puts the previous database back when the crash left no verified copy', async () => {
    const run = harness();
    fs.mkdirSync(path.join(dataRoot, 'Recovery', 'restore'), { recursive: true });
    fs.mkdirSync(path.join(dataRoot, 'Uploads'), { recursive: true });
    writeJournal(run.deps.config, recordAt([at('scratch-created'), at('live-renamed-aside')], 'swapping'));

    const outcome = await resolveInterrupted(run.deps);
    expect(outcome?.record.phase).toBe('rolled-back');
    expect(outcome?.record.reason_code).toBe('interrupted');
    const statements = run.sql.map((entry) => entry.statement);
    expect(statements.some((s) => s.includes('RENAME TO "clinic_system"'))).toBe(true);
    expect(restoreInProgress(run.deps.config)).toBe(false);
  });

  /**
   * The freeze is the one destructive step the journal cannot see: `ALLOW_CONNECTIONS false` is the statement before the rename, and a process that
   * died between them leaves the clinic's own database refusing connections while the journal shows no rename at all. The clean-up has to undo it,
   * or the record says the clinic was left unchanged about a clinic that cannot connect.
   */
  it('unfreezes the clinic\'s own database when the process died between freezing it and the rename', async () => {
    const run = harness();
    fs.mkdirSync(path.join(dataRoot, 'Recovery', 'restore'), { recursive: true });
    writeJournal(run.deps.config, recordAt([at('scratch-created'), at('live-connections-closed')], 'swapping'));

    const outcome = await resolveInterrupted(run.deps);
    expect(outcome?.record.phase).toBe('failed');
    expect(outcome?.record.reason_code).toBe('interrupted');
    const statements = run.sql.map((entry) => entry.statement);
    expect(statements).toContain('ALTER DATABASE "clinic_system" WITH ALLOW_CONNECTIONS true');
    expect(restoreInProgress(run.deps.config)).toBe(false);
  });
});

describe('the pieces a restore is built from', () => {
  /**
   * The statements answer in a value, and the resume paths decide with it: a mode, a size, whether a database exists. psql prints a table - a header, the
   * value and a "(1 row)" footer - unless it is asked for rows only, and every read here takes the last line of stdout. Without `-t` the post-swap check
   * would read the restored database's mode as "not recovered" and roll a good restore back; without `-A` a single value would carry its column padding.
   */
  it('asks psql for rows only and unaligned, because its answers are read', async () => {
    const calls: SpawnInput[] = [];
    const sql = restoreSql({
      config: config(),
      env: {},
      spawn: async (input) => {
        calls.push(input);
        return { code: 0, timedOut: false, stdout: 'recovered\n', stderr: '' };
      },
    });
    const answer = await sql('SELECT "mode" FROM "installation_states" LIMIT 1', 'app');
    expect(answer.stdout.trim()).toBe('recovered');
    const args = calls[0].args;
    expect(args).toContain('-t');
    expect(args).toContain('-A');
    // The connection string stays last: a psql whose getopt does not permute drops everything after the database name.
    expect(args[args.length - 1]).toMatch(/^postgresql:\/\//);
    expect(args.indexOf('-c')).toBeLessThan(args.length - 1);
  });

  it('keeps the owner URL parameters libpq accepts, and only the database changes', () => {
    const url = withDatabase(OWNER_URL, 'clinic_restore_x');
    expect(url).not.toContain('schema=');
    expect(url).toContain('/clinic_restore_x');
    expect(url).toContain('postgres:secret@');
  });

  it('refuses to build names for a database that is not a plain identifier', () => {
    const run = harness({ over: { DATABASE_MIGRATION_URL: 'postgresql://postgres:secret@127.0.0.1:5432/clinic-system' } });
    const verdict = preflight(run.deps, ARTIFACT);
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.reason).toBe('names');
  });
});

describe('a crash between a statement and the line that records it', () => {
  const base = (steps: RestoreRecord['steps'], phase: RestoreRecord['phase'], over: Partial<RestoreRecord> = {}): RestoreRecord => ({
    version: 1,
    restore_id: 'restore-race',
    request_id: 'req-race',
    artifact: ARTIFACT,
    point_in_time: '2026-12-23T10:00:00.000Z',
    operator: 'Dr. Sami',
    reason: 'restore',
    requested_by: null,
    started_at: '2026-12-25T20:00:00.000Z',
    finished_at: null,
    phase,
    outcome: null,
    reason_code: null,
    detail: null,
    next_step: null,
    names: {
      live_database: 'clinic_system',
      aside_database: 'clinic_system__pre_restore_20261225t200000z',
      scratch_database: 'clinic_restore_20261225t200000z',
      uploads_dir: path.join(dataRoot, 'Uploads'),
      aside_uploads_dir: `${path.join(dataRoot, 'Uploads')}.pre-restore-20261225t200000z`,
      staging_dir: path.join(dataRoot, 'Recovery', 'restore', '20261225t200000z-documents'),
    },
    steps,
    documents_since_backup: null,
    api_ready: null,
    space: null,
    // Required on the record since the pre-restore backup: a record that names none says so with `null`, and the crash tests below
    // are all about a restore that died before it could take one.
    pre_restore_backup: null,
    ...over,
  });
  const at = (name: RestoreRecord['steps'][number]['name']): RestoreRecord['steps'][number] => ({ name, at: '2026-12-25T20:00:01.000Z', detail: null });
  const journal = (record: RestoreRecord): void => {
    fs.mkdirSync(path.join(dataRoot, 'Recovery', 'restore'), { recursive: true });
    fs.mkdirSync(path.join(dataRoot, 'Uploads'), { recursive: true });
    writeJournal(config(), record);
  };

  it('puts the previous database back when the rename happened and the journal never heard of it', async () => {
    // The rename of the live database aside succeeded and the process died before the journal line. Nothing in the journal says a rename happened,
    // so the plan is clean-up - and clean-up must ask the server, which says the live name is empty and the aside name is taken.
    const run = harness({ databases: ['clinic_system__pre_restore_20261225t200000z', 'clinic_restore_20261225t200000z'] });
    journal(base([at('scratch-created'), at('documents-staged'), at('restored-and-verified'), at('live-connections-closed')], 'swapping'));

    const outcome = await resolveInterrupted(run.deps);
    expect(outcome?.record.phase).toBe('failed');
    expect(outcome?.record.reason_code).toBe('interrupted-put-back');
    const statements = run.sql.map((entry) => entry.statement);
    expect(statements).toContain('ALTER DATABASE "clinic_system__pre_restore_20261225t200000z" RENAME TO "clinic_system"');
    expect(statements[statements.length - 1]).toBe('ALTER DATABASE "clinic_system" WITH ALLOW_CONNECTIONS true');
  });

  it('says the clinic is NOT on its data when it cannot put the previous database back', async () => {
    const run = harness({
      databases: ['clinic_system__pre_restore_20261225t200000z'],
      sql: (statement) => (/RENAME TO "clinic_system"/.test(statement) ? { code: 1, stdout: '', stderr: 'ERROR: permission denied to rename database\n' } : undefined),
    });
    journal(base([at('scratch-created'), at('live-connections-closed')], 'swapping'));

    const outcome = await resolveInterrupted(run.deps);
    expect(outcome?.record.reason_code).toBe('interrupted-incomplete');
    expect(outcome?.record.next_step).toContain('clinic_system__pre_restore_20261225t200000z');
  });

  it('finishes the swap when the rename into place happened and the journal line did not', async () => {
    // The scratch database was renamed to the live name and the process died before recording it. Renaming again fails - and the server says the live
    // name holds the armed copy, so the step is done and the restore continues rather than being rolled back over a missed line.
    const run = harness({
      databases: ['clinic_system', 'clinic_system__pre_restore_20261225t200000z'],
      sql: (statement) => (/RENAME TO "clinic_system"/.test(statement) ? { code: 1, stdout: '', stderr: 'ERROR: database "clinic_restore_20261225t200000z" does not exist\n' } : undefined),
    });
    journal(base([at('restored-and-verified'), at('live-connections-closed'), at('live-renamed-aside')], 'swapping'));

    const outcome = await resolveInterrupted(run.deps);
    expect(outcome?.record.phase).toBe('completed');
    expect(outcome?.record.steps.map((entry) => entry.name)).toContain('scratch-renamed-into-place');
  });

  it('does not move a good restore aside when the documents were swapped without the journal line', async () => {
    // Both renames ran, the journal line did not. Repeating the swap would move the restored documents into a failed-restore directory and put the
    // clinic's old ones back over a good restore, so the state itself is the evidence that the step is done.
    const run = harness({ databases: ['clinic_system', 'clinic_system__pre_restore_20261225t200000z'] });
    journal(base([at('restored-and-verified'), at('live-renamed-aside'), at('scratch-renamed-into-place'), at('live-accepts-connections')], 'swapped'));
    fs.mkdirSync(path.join(dataRoot, 'Uploads.pre-restore-20261225t200000z'), { recursive: true });
    fs.writeFileSync(path.join(dataRoot, 'Uploads', 'restored.pdf'), 'restored');
    fs.writeFileSync(path.join(dataRoot, 'Uploads.pre-restore-20261225t200000z', 'old.pdf'), 'old');

    const outcome = await resolveInterrupted(run.deps);
    expect(outcome?.record.phase).toBe('completed');
    expect(outcome?.record.steps.map((entry) => entry.name)).toContain('documents-swapped');
    expect(fs.existsSync(path.join(dataRoot, 'Uploads', 'restored.pdf'))).toBe(true);
    expect(fs.existsSync(path.join(dataRoot, 'Uploads.pre-restore-20261225t200000z', 'old.pdf'))).toBe(true);
  });

  it('never reports rolled-back when the rollback itself failed', async () => {
    const run = harness({
      // `runRestore` stamps its names from the harness clock (21:00Z), so the aside name it will use is the 210000 one.
      databases: ['clinic_system', 'clinic_system__pre_restore_20261225t210000z'],
      sql: (statement) => {
        if (/FROM "installation_states"/.test(statement)) return { code: 1, stdout: '', stderr: 'FATAL: password authentication failed\n' };
        if (/RENAME TO "clinic_system"/.test(statement)) return { code: 1, stdout: '', stderr: 'ERROR: database "clinic_system" is being accessed by other users\n' };
        return undefined;
      },
    });
    const { record } = await runRestore(run.deps, input);
    expect(record.outcome).toBe('failed');
    expect(record.reason_code).toBe('rollback-incomplete');
    expect(record.next_step).toContain('NOT on its own data');
    expect(record.next_step).toContain(record.names.aside_database);
  });

  it('ends the sessions that came back before it puts the previous database back (#959)', async () => {
    // The swap closes what it finds and then unfreezes the restored copy - and the API, which no restore ever stops, reconnects to it. The
    // rollback's rename is refused while those sessions are attached, which is how run 52100962142 ended `rollback-incomplete` with "There are 5
    // other sessions using the database" and left the clinic on the restore's copy. The rollback has to do what the swap already does.
    let attached = 0;
    let swapped = false;
    const run = harness({
      sql: (statement) => {
        if (/RENAME TO "clinic_system"$/.test(statement)) swapped = true;
        if (/FROM "installation_states"/.test(statement)) return { code: 1, stdout: '', stderr: 'FATAL: password authentication failed\n' };
        // The restored copy accepts connections, and the clinic's API reconnects to it at once.
        if (swapped && /^ALTER DATABASE "clinic_system" WITH ALLOW_CONNECTIONS true/.test(statement)) {
          attached = 5;
          return undefined;
        }
        if (/pg_terminate_backend/.test(statement)) {
          attached = 0;
          return { code: 0, stdout: '5\n', stderr: '' };
        }
        if (attached > 0 && /RENAME TO "clinic_system__failed_restore_/.test(statement)) {
          return { code: 1, stdout: '', stderr: 'ERROR:  database "clinic_system" is being accessed by other users\nDETAIL:  There are 5 other sessions using the database.\n' };
        }
        return undefined;
      },
    });
    const { record } = await runRestore(run.deps, input);

    // The clinic is back on its own data, which it cannot be while the rollback's rename is refused.
    expect(record.phase).toBe('rolled-back');
    expect(record.reason_code).toBe('app-role');
    // And the sessions were ended from the maintenance connection: a terminate issued from the live database is refused once it stops accepting
    // connections, which is a fact this module already learned from a real server.
    const ended = run.sql.filter((entry) => /pg_terminate_backend/.test(entry.statement));
    expect(ended.length).toBeGreaterThan(1);
    expect(ended[ended.length - 1].role).toBe('maintenance');
    // After the rollback's own rename was first attempted and before the rename that puts the previous database back.
    const statements = run.sql.map((entry) => entry.statement);
    const lastEnd = statements.map((s) => (/pg_terminate_backend/.test(s) ? 1 : 0)).lastIndexOf(1);
    const putBack = statements.findIndex((s) => /RENAME TO "clinic_system"$/.test(s) && statements.indexOf(s) > statements.findIndex((x) => /RENAME TO "clinic_system__failed_restore_/.test(x)));
    expect(putBack).toBeGreaterThan(lastEnd);
  });

  it('a rollback that still cannot rename says which sessions are attached (#959)', async () => {
    // Sessions that outlive the terminate - a connection that comes back between the two statements, or a role the server will not let end them -
    // are the case where a count was all a person had. The failure names the owners instead: what the session is, who it is, and where.
    const run = harness({
      sql: (statement) => {
        if (/FROM "installation_states"/.test(statement)) return { code: 1, stdout: '', stderr: 'FATAL: password authentication failed\n' };
        if (/application_name/.test(statement)) {
          return { code: 0, stdout: 'clinic-api as clinic_app on clinic_system\nclinic-api as clinic_app on clinic_system\nclinic-worker as clinic_app on clinic_system\n', stderr: '' };
        }
        if (/RENAME TO "clinic_system__failed_restore_/.test(statement)) {
          return { code: 1, stdout: '', stderr: 'ERROR:  database "clinic_system" is being accessed by other users\nDETAIL:  There are 3 other sessions using the database.\n' };
        }
        return undefined;
      },
    });
    const { record } = await runRestore(run.deps, input);

    expect(record.reason_code).toBe('rollback-incomplete');
    expect(record.detail).toContain('3 attached');
    expect(record.detail).toContain('clinic-api as clinic_app on clinic_system');
    expect(record.detail).toContain('clinic-worker as clinic_app on clinic_system');
  });
});

/**
 * #1034: the clinic's own processes are stopped for the length of the restore.
 *
 * The defect these cases exist for: the pool the API holds does not learn that the database under it was renamed, so every connection in it
 * answered "Database clinic_system does not exist" while a brand new one worked. The pool cannot go stale if it does not exist - and the fence
 * has to cover the checkpoint too, because a checkpoint taken from a database that is being written to is not a checkpoint.
 */
describe('the clinic\'s processes are stopped for the length of the restore', () => {
  it('stops them for the swap and not for the restore, and starts them when it is done', async () => {
    fs.mkdirSync(path.join(dataRoot, 'Uploads'), { recursive: true });
    const run = harness();
    const { record } = await runRestore(run.deps, input);

    expect(record.outcome).toBe('completed');
    expect(run.writerCalls).toEqual(['stop', 'start']);
    // The restore contract keeps the clinic working while the archive is staged, verified and backed up - and a `pg_dump` is a consistent snapshot on
    // its own. So the first statement of the restore is issued with the clinic up: no `writers-stopped` step exists yet when it runs.
    expect(run.sql.length).toBeGreaterThan(0);
    const stepsAtFirstStatement = run.sql[0].journalAtCall?.steps.map((entry) => entry.name) ?? [];
    expect(stepsAtFirstStatement).not.toContain('writers-stopped');
    // The fence is recorded before the first rename, which is the only reason it exists: the pool the API holds across it.
    const rename = run.sql.findIndex((entry) => /RENAME TO "clinic_system"/.test(entry.statement));
    expect(rename).toBeGreaterThan(0);
    const stepsAtRename = run.sql[rename].journalAtCall?.steps.map((entry) => entry.name) ?? [];
    expect(stepsAtRename).toContain('writers-stopped');
    // And the checkpoint is taken before the fence, not under it.
    const steps = record.steps.map((entry) => entry.name);
    expect(steps.indexOf('pre-restore-backup')).toBeLessThan(steps.indexOf('writers-stopped'));
    expect(steps.indexOf('writers-stopped')).toBeLessThan(steps.indexOf('live-connections-closed'));
    expect(steps.indexOf('writers-started')).toBeGreaterThan(steps.indexOf('writers-stopped'));
  });

  it('refuses before anything is replaced when a writer will not stop, and leaves the clinic as it found it', async () => {
    fs.mkdirSync(path.join(dataRoot, 'Uploads'), { recursive: true });
    const run = harness({ stopWriters: { ok: false, detail: 'clinic-api did not reach STOPPED within 60s (it is STOP_PENDING)' } });
    const { record } = await runRestore(run.deps, input);

    expect(record.outcome).toBe('failed');
    expect(record.reason_code).toBe('writers-running');
    expect(record.detail).toContain('clinic-api did not reach STOPPED');
    // The staging work ran with the clinic up, and none of it is left behind: no rename, and the scratch database this restore made is dropped.
    expect(run.sql.some((entry) => /RENAME TO/.test(entry.statement))).toBe(false);
    expect(run.sql.some((entry) => /DROP DATABASE/.test(entry.statement))).toBe(true);
    // The refusal is about the restore, not about the clinic: the gateway was already down when the API would not stop, so the clinic is put
    // back up rather than left half closed.
    expect(run.writerCalls).toEqual(['stop', 'start']);
    expect(record.next_step).toContain('running again');
  });

  it('refuses and brings the clinic back up when the stop itself throws', async () => {
    fs.mkdirSync(path.join(dataRoot, 'Uploads'), { recursive: true });
    // `spawnChild` rejects when the child cannot be started at all. Before this was caught, the rejection left `runRestore` before its `try`:
    // gateway stopped, API possibly not, no journal entry, no `finally`.
    const run = harness({ stopWritersThrows: 'spawn sc.exe ENOENT' });
    const { record, recordPath } = await runRestore(run.deps, input);

    expect(record.outcome).toBe('failed');
    expect(record.reason_code).toBe('writers-running');
    expect(record.detail).toContain('spawn sc.exe ENOENT');
    expect(run.sql.some((entry) => /RENAME TO/.test(entry.statement))).toBe(false);
    expect(run.writerCalls).toEqual(['stop', 'start']);
    expect(record.next_step).toContain('running again');
    // And the refusal is filed: the archive exists, and the working journal is gone rather than left for the next process to resolve.
    expect(fs.existsSync(recordPath)).toBe(true);
    expect(fs.existsSync(restoreJournalPath(run.config))).toBe(false);
  });

  it('leaves them down when the first rename landed and the second did not', async () => {
    fs.mkdirSync(path.join(dataRoot, 'Uploads'), { recursive: true });
    // The swap is two renames. The second one is made to fail here, and the rollback with it, so the journal holds `live-renamed-aside` and no
    // `scratch-renamed-into-place` - the one state where the live name is free and there is nothing for the clinic to serve. It used to read as
    // "nothing was swapped" and start the clinic in front of a database that does not exist.
    const run = harness({
      databases: ['clinic_system', 'clinic_system__pre_restore_20261225t210000z'],
      sql: (statement) => (/RENAME TO "clinic_system"/.test(statement)
        ? { code: 1, stdout: '', stderr: 'ERROR:  database "clinic_system" already exists' }
        : undefined),
    });
    const { record } = await runRestore(run.deps, input);

    const names = record.steps.map((entry) => entry.name);
    expect(names).toContain('live-renamed-aside');
    expect(names).not.toContain('scratch-renamed-into-place');
    expect(record.reason_code).toBe('rollback-incomplete');
    // Never started: the live name is free, so starting the clinic would put it in front of nothing.
    expect(run.writerCalls).toEqual(['stop']);
    expect(record.next_step).toContain('The clinic is not running');
    // And the instruction that gets the database back is still in the record, not replaced by the sentence about the services.
    expect(record.next_step).toContain('clinic_system__pre_restore_20261225t210000z');
  });

  it('says the clinic is not serving when a start did not take', async () => {
    fs.mkdirSync(path.join(dataRoot, 'Uploads'), { recursive: true });
    const run = harness({ startWriters: { ok: false, detail: 'clinic-worker did not reach RUNNING within 60s (it is START_PENDING)' } });
    const { record } = await runRestore(run.deps, input);

    // The restore itself succeeded; what is not true is that the clinic is running again.
    expect(record.outcome).toBe('completed');
    expect(record.steps.map((entry) => entry.name)).not.toContain('writers-started');
    expect(record.next_step).toContain('clinic-worker did not reach RUNNING');
    expect(record.next_step).toContain('Start them by hand');
  });

  it('leaves them down when the restore swapped the database and could not finish, and says so', async () => {
    fs.mkdirSync(path.join(dataRoot, 'Uploads'), { recursive: true });
    const run = harness({
      // The activation is a child process (`recovery-activate.js`) and it is the last step after the swap. Failing it leaves the restored copy in
      // place and verified but never activated - the one outcome the restore deliberately does not roll back, because rolling back would throw away
      // a good restore. That is exactly the state where the clinic must not be started.
      child: (spawnInput) => (/recovery-activate\.js/.test(String(spawnInput.args[0] ?? ''))
        ? { code: 1, timedOut: false, stdout: '', stderr: 'recovery-activate: the installation could not be marked active' }
        : undefined),
    });
    const { record } = await runRestore(run.deps, input);

    expect(record.outcome).toBe('failed');
    expect(record.reason_code).toBe('activation');
    // The start did not run: a clinic in front of a database the restore did not finish is worse than a clinic that is closed and told why.
    expect(run.writerCalls).toEqual(['stop']);
    expect(record.next_step).toContain('The clinic is not running');
  });
});

/**
 * T139 / #1163: a backup taken by another version.
 *
 * The sequence this exists for is the one that happens in a clinic: the machine is updated, and only afterwards does somebody need to restore a backup
 * that was taken *before* the update. The data comes back at the older schema and the program serving it is the newer one, so the restored database is
 * brought up to the installed version through the same five commands the installer and the update run - and when that cannot complete, the restore is
 * rolled back and the operator reads which version the backup came from and which version this installation is.
 */
describe('a backup taken by another version (#1163)', () => {
  const migrationFolder = (name: string): string => path.join(root, 'bundle', 'server', 'prisma', 'migrations', name);
  const installedMigrationsAt = (...names: string[]): void => {
    for (const name of names) fs.mkdirSync(migrationFolder(name), { recursive: true });
  };
  const recordVersion = (version: string): void => {
    fs.mkdirSync(path.join(dataRoot, 'Configuration'), { recursive: true });
    fs.writeFileSync(path.join(dataRoot, 'Configuration', 'installation.json'), JSON.stringify({ version, installed_at: '2026-12-01T00:00:00Z' }));
  };
  const placeSchemaStep = (where: 'installed' | 'bundle' = 'bundle'): string => {
    const directory = where === 'installed' ? path.join(root, 'bundle', 'server', 'deploy', 'windows', 'native') : path.join(root, 'bundle', 'deploy', 'windows', 'native');
    fs.mkdirSync(directory, { recursive: true });
    const file = path.join(directory, 'schema-step.ps1');
    fs.writeFileSync(file, '# the fixture: the wrapper that owns nothing but the call\n');
    return file;
  };
  /** The shell's own line, which is where the version of the backup comes from. */
  const RESTORE_SAID = 'restore: backup taken by 0.1.0\nrestore: done in 3s\n';
  const applied = (names: string[]) => (statement: string): SqlResult | undefined =>
    /FROM _prisma_migrations/.test(statement) ? { code: 0, stdout: names.map((name) => `${name}\n`).join(''), stderr: '' } : undefined;
  const shell = (said: string, schemaCode = 0) => (input: SpawnInput): ChildResult | undefined => {
    // `restore.sh` is run as `bash <script> <dump> ...` from `stage()`, so the script is the first argument.
    if (String(input.args[0] ?? '').endsWith('restore.sh')) return { code: 0, timedOut: false, stdout: said, stderr: '' };
    if (input.file === 'powershell') return { code: schemaCode, timedOut: false, stdout: schemaCode === 0 ? 'OK  the roles, the migrations, the queue schema and the stock placement are done\n' : 'FAILED migrations exit 1: P3009\n', stderr: '' };
    return undefined;
  };

  it('reads the version the backup came from out of the line the shell prints, and nothing else', () => {
    expect(backupVersionOf(RESTORE_SAID)).toBe('0.1.0');
    expect(backupVersionOf('restore: backup taken by an installation that recorded no version\nrestore: done in 1s\n')).toBeNull();
    // A backup taken before the fix records the settings template's placeholder, which is not a version anybody can compare against: the record says the
    // backup names no version rather than naming `local` as one.
    expect(backupVersionOf('restore: backup taken by local\n')).toBeNull();
    expect(backupVersionOf('restore: backup taken by dev\n')).toBeNull();
    expect(backupVersionOf('restore: done in 1s\n')).toBeNull();
  });

  it('brings a restored database up to the installed version, and says so with both versions', async () => {
    installedMigrationsAt('20261219030000_queue_schema', '20261230090000_control_screen');
    recordVersion('0.2.0');
    const wrapper = placeSchemaStep();
    const run = harness({ child: shell(RESTORE_SAID), sql: applied(['20261219030000_queue_schema']) });

    const { record } = await runRestore(run.deps, input);

    expect(record.phase).toBe('completed');
    expect(record.outcome).toBe('completed');
    expect(record.backup_version).toBe('0.1.0');
    expect(record.installed_version).toBe('0.2.0');
    // The fact support will be asked for, in the field the operator's screen reads.
    expect(record.detail).toContain('0.1.0');
    expect(record.detail).toContain('0.2.0');
    expect(record.next_step).toBeNull();
    const steps = record.steps.map((entry) => entry.name);
    expect(steps).toContain('schema-migrating');
    expect(steps).toContain('schema-migrated');
    expect(steps).not.toContain('schema-current');
    // The five commands ran through the one file that owns their order, once, with the installation's own paths.
    const calls = run.children.filter((child) => child.file === 'powershell');
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toContain(wrapper);
    expect(calls[0].args).toContain(path.join(dataRoot, 'Configuration', '.env'));
    // And it ran before anything was activated: the clinic is not served a database whose schema was not brought up first.
    expect(steps.indexOf('schema-migrated')).toBeLessThan(steps.indexOf('activated'));
  });

  it('refuses when the migration cannot complete, names both versions, and puts the previous database back', async () => {
    installedMigrationsAt('20261219030000_queue_schema', '20261230090000_control_screen');
    recordVersion('0.2.0');
    placeSchemaStep();
    const run = harness({ child: shell(RESTORE_SAID, 1), sql: applied(['20261219030000_queue_schema']) });

    const { record } = await runRestore(run.deps, input);

    expect(record.phase).toBe('rolled-back');
    expect(record.reason_code).toBe('migrate');
    expect(record.detail).toContain('0.1.0');
    expect(record.detail).toContain('0.2.0');
    expect(record.detail).toContain('P3009');
    expect(record.next_step).not.toBeNull();
    const steps = record.steps.map((entry) => entry.name);
    expect(steps).not.toContain('schema-migrated');
    expect(steps).not.toContain('activated');
    // The clinic keeps the database it had, under its own name, and the half-migrated copy is the one that is kept aside.
    expect(steps).toContain('rolled-back-database');
  });

  it('refuses a backup taken by a newer installation, because no forward-only migration undoes one', async () => {
    installedMigrationsAt('20261219030000_queue_schema');
    recordVersion('0.2.0');
    placeSchemaStep();
    const run = harness({ child: shell(RESTORE_SAID), sql: applied(['20261219030000_queue_schema', '20270101000000_a_later_schema']) });

    const { record } = await runRestore(run.deps, input);

    expect(record.phase).toBe('rolled-back');
    expect(record.reason_code).toBe('backup-newer');
    expect(record.detail).toContain('20270101000000_a_later_schema');
    expect(record.detail).toContain('0.2.0');
    expect(run.children.some((child) => child.file === 'powershell')).toBe(false);
    expect(record.steps.map((entry) => entry.name)).toContain('rolled-back-database');
  });

  it("leaves a backup at this installation's own schema on the path it takes today", async () => {
    installedMigrationsAt('20261219030000_queue_schema');
    recordVersion('0.2.0');
    placeSchemaStep();
    const run = harness({ child: shell(RESTORE_SAID), sql: applied(['20261219030000_queue_schema']) });

    const { record } = await runRestore(run.deps, input);

    expect(record.phase).toBe('completed');
    expect(record.detail).toBeNull();
    expect(record.steps.map((entry) => entry.name)).toContain('schema-current');
    expect(run.children.some((child) => child.file === 'powershell')).toBe(false);
  });

  it('records that the schema could not be compared rather than refusing a clinic its own data', async () => {
    // No program folder to read the installed migrations from: a fact about the installation, not about the backup. The restore completes and the
    // record says the comparison did not happen, which is the honest version of "same version" and never promoted to it.
    recordVersion('0.2.0');
    const run = harness({ child: shell(RESTORE_SAID), sql: applied([]) });

    const { record } = await runRestore(run.deps, input);

    expect(record.phase).toBe('completed');
    expect(record.steps.map((entry) => entry.name)).toContain('schema-unchecked');
    expect(record.steps.map((entry) => entry.name)).not.toContain('schema-current');
    // And the operator's sentence says the comparison did not happen: "restored" must not read as "verified against this version".
    expect(record.detail).toContain('was not compared');
    expect(record.detail).toContain('prisma');
  });

  it('counts every migration directory, including the baseline every history begins with', async () => {
    // `0_init` is a migration like any other, and it does not start with a timestamp. Filtering by name shape dropped it, so a backup that had it looked
    // like one from a newer installation and the restore was refused - on a Windows lane, with the product's own message.
    installedMigrationsAt('0_init', '20261219030000_queue_schema');
    recordVersion('0.2.0');
    placeSchemaStep();
    const run = harness({ child: shell(RESTORE_SAID), sql: applied(['0_init', '20261219030000_queue_schema']) });

    const { record } = await runRestore(run.deps, input);

    expect(record.phase).toBe('completed');
    expect(record.steps.map((entry) => entry.name)).toContain('schema-current');
    expect(run.children.some((child) => child.file === 'powershell')).toBe(false);
  });

  it('prefers the schema step the installation carries to the copy in the bundle', () => {
    const installed = placeSchemaStep('installed');
    placeSchemaStep('bundle');
    installedMigrationsAt('20261219030000_queue_schema');
    const resolved = config();
    expect(schemaStepInvocation(resolved)?.args).toContain(installed);
    expect(installedMigrations(resolved)).toEqual(['20261219030000_queue_schema']);
  });
});
