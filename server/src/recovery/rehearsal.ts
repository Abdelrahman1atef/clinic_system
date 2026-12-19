/**
 * 079 (WP-06, WP-05 T040): the restore rehearsal, run by the service on a clinic's own machine.
 *
 * A backup nobody restored is a hope. The rehearsal here takes the newest encrypted dump off the clinic's own disk, decrypts it with the key on the
 * clinic's own media, restores it into a scratch database on the same PostgreSQL, and verifies the result against the manifest - which is exactly the
 * check that would fail on the day of a real restore, performed on a day when it does not matter.
 *
 * Three things it deliberately does not do:
 *
 *   - it does not run without the key. The key is off the machine by design, so a rehearsal is only possible while the stick is plugged in. The
 *     state records when it last ran, and `status` prints that date, because a rehearsal that silently stopped happening is the same as one that
 *     never did;
 *   - it does not claim the objectives it cannot measure. §19.4 asks for unreconciled financial totals and duplicate external submissions too, and
 *     those need a person comparing a clinic's books, not a script. The record carries the rows it measured and the README names the rest;
 *   - it does not leave the decrypted documents behind. The restored copies are patient data in the clear, so the workspace is removed whether the
 *     rehearsal passed or failed.
 */

import fs from 'fs';
import path from 'path';

import { toBashPath, type RecoveryConfig } from './config';
import type { SpawnFn } from './exec';
import type { Rehearsal, RecoveryState } from './state';

export const rehearsalDue = (state: RecoveryState, now: Date, everyDays: number): boolean => {
  const last = state.rehearsal?.finished_at ?? null;
  if (!last) return true;
  const at = new Date(last);
  if (Number.isNaN(at.getTime())) return true;
  return now.getTime() - at.getTime() >= everyDays * 24 * 60 * 60 * 1000;
};

/** The newest `*.dump.age` in `<target>/hourly`, by the UTC timestamp in its name rather than by directory order. */
export const newestDump = (targetWindowsPath: string): { name: string; finishedAt: Date } | null => {
  const dir = path.join(targetWindowsPath, 'hourly');
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return null;
  }
  const dumps = names.filter((name) => name.endsWith('.dump.age')).sort();
  if (dumps.length === 0) return null;
  const name = dumps[dumps.length - 1];
  const stamp = /^(\d{8}T\d{6})Z\.dump\.age$/.exec(name);
  const finishedAt = stamp
    ? new Date(
        Date.UTC(
          Number(stamp[1].slice(0, 4)),
          Number(stamp[1].slice(4, 6)) - 1,
          Number(stamp[1].slice(6, 8)),
          Number(stamp[1].slice(9, 11)),
          Number(stamp[1].slice(11, 13)),
          Number(stamp[1].slice(13, 15)),
        ),
      )
    : new Date(0);
  return { name, finishedAt };
};

/**
 * The rows the record is rendered from, in `rehearsal-record.sh`'s own input format. The verdicts are the judgements this rehearsal is entitled to
 * make - a measurement alone is evidence, not a verdict - and they are computed here rather than by the recorder, which refuses to infer one.
 *
 * §19.4's other three objectives (cloud RPO, unreconciled financial totals, duplicate external submissions) are deliberately absent: they need a person
 * comparing a clinic's books or an upload path this installation does not have, and a row that says NOT MEASURED would make every rehearsal record a
 * failure for a reason nobody can fix. The README names them instead.
 */
export const buildObjectives = (input: { rpoSeconds: number; restoreSeconds: number; verified: boolean; dumpName: string }): string =>
  [
    `Local healthy RPO|1 hour or less|${input.rpoSeconds}s|${input.rpoSeconds <= 3600 ? 'PASS' : 'FAIL'}|age of ${input.dumpName} at the start of the rehearsal`,
    `Reference recovery time|4 hours or less|${input.restoreSeconds}s|${input.restoreSeconds <= 4 * 3600 ? 'PASS' : 'FAIL'}|restore.sh elapsed, on this machine`,
    `Missing referenced files|Zero|${input.verified ? 'none reported' : 'see the restore output'}|${input.verified ? 'PASS' : 'FAIL'}|verify-restore compared the restored rows against the manifest`,
    `Confirmed incorrect recovery success|Zero|${input.verified ? 'verify-restore passed' : 'verify-restore failed'}|${input.verified ? 'PASS' : 'FAIL'}|restore.sh exit code`,
  ].join('\n');

export interface RehearsalDeps {
  config: RecoveryConfig;
  env: NodeJS.ProcessEnv;
  spawn: SpawnFn;
  now: () => Date;
  log: (event: string, fields?: Record<string, unknown>) => void;
}

/**
 * The one door a connection string goes through before a psql child sees it. libpq refuses Prisma's query parameters with
 * `invalid URI query parameter: schema` and exits before it connects - and every URL in the installation's `.env` carries `?schema=public`, because
 * `deploy/env.local.example` writes it and the installer only rewrites host and port. This was applied to the scratch database and not to the owner
 * connection, so the rehearsal died in 90 milliseconds on a URL the backup had already learned to strip.
 */
export const libpqUrl = (url: string): string => {
  const parsed = new URL(url);
  for (const key of ['schema', 'connection_limit', 'pool_timeout', 'pgbouncer', 'statement_cache_size', 'socket_timeout']) parsed.searchParams.delete(key);
  return parsed.toString();
};

const databaseUrlWith = (url: string, database: string): string => {
  const parsed = new URL(libpqUrl(url));
  parsed.pathname = `/${database}`;
  // `restore.sh` strips the target's parameters anyway; doing it here keeps the name we create and the name we restore into the same string.
  return parsed.toString();
};

const stamp = (date: Date): string => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

/** The last non-empty line of a child's output: the sentence a person can act on, when a tool wrote it. */
const lastLine = (text: string): string | null => {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return lines.length === 0 ? null : lines[lines.length - 1];
};

export const runRehearsal = async (deps: RehearsalDeps): Promise<Rehearsal> => {
  const startedAt = deps.now();
  const skipped = (reason: string): Rehearsal => ({
    started_at: startedAt.toISOString(),
    finished_at: deps.now().toISOString(),
    outcome: 'skipped',
    reason,
    restore_seconds: null,
    rpo_seconds: null,
    record_path: null,
  });

  const key = deps.config.keyFile;
  const target = deps.config.targetWindowsPath;
  if (!key) return skipped('key-absent');
  if (!target) return skipped('no-target');

  const dump = newestDump(target);
  if (!dump) {
    return {
      started_at: startedAt.toISOString(),
      finished_at: deps.now().toISOString(),
      outcome: 'failed',
      reason: 'target-empty',
      restore_seconds: null,
      rpo_seconds: null,
      record_path: null,
    };
  }

  const ownerRaw = (deps.config.env.DATABASE_MIGRATION_URL ?? '').trim();
  const ownerUrl = ownerRaw === '' ? '' : libpqUrl(ownerRaw);
  if (ownerUrl === '') {
    return {
      started_at: startedAt.toISOString(),
      finished_at: deps.now().toISOString(),
      outcome: 'failed',
      reason: 'no-owner-url',
      restore_seconds: null,
      rpo_seconds: null,
      record_path: null,
    };
  }

  const database = `clinic_rehearsal_${stamp(startedAt).toLowerCase().replace('t', '_').replace('z', '')}`;
  const scratchUrl = databaseUrlWith(ownerUrl, database);
  fs.mkdirSync(deps.config.rehearsalDir, { recursive: true });
  const workspace = fs.mkdtempSync(path.join(deps.config.rehearsalDir, 'rehearsal-'));
  const restored = path.join(workspace, 'restored');
  fs.mkdirSync(restored, { recursive: true });
  const childEnv = {
    ...deps.env,
    // `restore.sh` refuses to run without the two role passwords, and it refuses a target that is the database this server runs on.
    DB_APP_PASSWORD: deps.config.env.DB_APP_PASSWORD ?? '',
    DB_BYPASS_PASSWORD: deps.config.env.DB_BYPASS_PASSWORD ?? '',
    DB_STORE_PASSWORD: deps.config.env.DB_STORE_PASSWORD ?? '',
    APP_DIR: deps.config.appDir,
  };

  // `psql.exe` directly, with the connection string as an argv element rather than inside a shell string: a password may contain a `$`, a backtick or
  // a quote, and a shell would expand or end on it. The database name is `[a-z0-9_]` by construction, so the statement needs no quoting either.
  // The connection string is the LAST argument. psql takes its options before the database name, and a build whose getopt does not permute - the Windows
  // one - ignores everything after it: `psql <url> -X -q -c <sql>` drops the flags with a warning, never runs the statement, and exits non-zero. That is
  // how this rehearsal failed at `CREATE DATABASE` in 24 milliseconds on a machine where the shell scripts had already been fixed for the same reason.
  // `-w` as well, because a supervised child that waits for a password prompt waits until its deadline.
  const psql = (statement: string) =>
    deps.spawn({
      file: path.join(deps.config.pgBinDir, 'psql.exe'),
      args: ['-X', '-q', '-w', '-v', 'ON_ERROR_STOP=1', '-c', statement, ownerUrl],
      env: childEnv,
      timeoutMs: 60_000,
    });

  let created = false;
  let restoreCode: number | null = null;
  let restoreOutput = '';
  try {
    const create = await psql(`CREATE DATABASE ${database}`);
    if (create.code !== 0) {
      // psql's own line, not just the code: `scratch-database` was a bare word for a failure whose message was
      // `invalid URI query parameter: schema`, and that cost a run to read.
      const said = lastLine(create.stderr) ?? lastLine(create.stdout);
      deps.log('rehearsal_failed', { reason: 'scratch-database', detail: said });
      return {
        started_at: startedAt.toISOString(),
        finished_at: deps.now().toISOString(),
        outcome: 'failed',
        reason: 'scratch-database',
        detail: said,
        restore_seconds: null,
        rpo_seconds: null,
        record_path: null,
      };
    }
    created = true;

    // The documents first: `restore.sh` verifies the restored database against them, so a restore that skipped this would report every referenced
    // document missing.
    const documents = await deps.spawn({
      file: deps.config.bashExe,
      args: [deps.config.restoreDocumentsScript, `${toBashPath(target)}/files/`, toBashPath(key), toBashPath(restored)],
      env: childEnv,
      timeoutMs: deps.config.rehearsalTimeoutMs,
    });
    if (documents.code !== 0) {
      deps.log('rehearsal_documents_failed', { code: documents.code, output: documents.stderr.slice(-2000) });
      return {
        started_at: startedAt.toISOString(),
        finished_at: deps.now().toISOString(),
        outcome: 'failed',
        reason: 'documents',
        restore_seconds: null,
        rpo_seconds: null,
        record_path: null,
      };
    }

    const restore = await deps.spawn({
      file: deps.config.bashExe,
      args: [
        deps.config.restoreScript,
        `${toBashPath(target)}/hourly/${dump.name}`,
        '--key',
        toBashPath(key),
        '--target',
        scratchUrl,
        '--operator',
        'clinic-recovery',
        '--reason',
        'monthly restore rehearsal on this machine',
        '--files',
        toBashPath(restored),
      ],
      env: childEnv,
      timeoutMs: deps.config.rehearsalTimeoutMs,
    });
    restoreCode = restore.code;
    restoreOutput = `${restore.stdout}\n${restore.stderr}`;
    if (restore.timedOut) {
      return {
        started_at: startedAt.toISOString(),
        finished_at: deps.now().toISOString(),
        outcome: 'failed',
        reason: 'timeout',
        restore_seconds: null,
        rpo_seconds: null,
        record_path: null,
      };
    }

    const finishedAt = deps.now();
    const restoreSeconds = Math.round((finishedAt.getTime() - startedAt.getTime()) / 1000);
    const rpoSeconds = Math.max(0, Math.round((startedAt.getTime() - dump.finishedAt.getTime()) / 1000));
    const verified = restore.code === 0;

    // The record is the artefact: `rehearsal-record.sh` renders one row per objective and refuses to turn a measurement into a verdict, so the rows
    // below carry the judgement they were measured with.
    const objectives = buildObjectives({ rpoSeconds, restoreSeconds, verified, dumpName: dump.name });

    const recordPath = path.join(deps.config.rehearsalDir, `${stamp(startedAt).slice(0, 8)}T${stamp(startedAt).slice(9)}.md`);
    const record = await deps.spawn({
      file: deps.config.bashExe,
      args: [deps.config.rehearsalRecordScript],
      env: childEnv,
      timeoutMs: 60_000,
      stdin: `${objectives}\n`,
    });
    fs.mkdirSync(path.dirname(recordPath), { recursive: true });
    fs.writeFileSync(recordPath, record.stdout, 'utf8');

    deps.log('rehearsal_finished', { verified, restore_seconds: restoreSeconds, rpo_seconds: rpoSeconds, record: recordPath });
    return {
      started_at: startedAt.toISOString(),
      finished_at: finishedAt.toISOString(),
      outcome: verified ? 'passed' : 'failed',
      reason: verified ? null : 'verify-restore',
      restore_seconds: restoreSeconds,
      rpo_seconds: rpoSeconds,
      record_path: recordPath,
    };
  } finally {
    // The decrypted documents are patient data in the clear: they go whatever happened.
    fs.rmSync(workspace, { recursive: true, force: true });
    if (created) {
      await psql(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    }
    if (restoreCode !== null && restoreCode !== 0) deps.log('rehearsal_restore_output', { output: restoreOutput.slice(-4000) });
  }
};
