/**
 * T092 (079 WP-05/WP-06, issue #600): the restore a person can start from the product.
 *
 * The shape is #600's, and the order is the whole argument:
 *
 *   1. nothing is replaced until the backup has been proved. The archive is restored into a scratch database on the same PostgreSQL and verified
 *      against its own manifest by `restore.sh` - the same check the monthly rehearsal runs - while the clinic keeps working on the database it has;
 *   2. the swap is short and journaled. The live database is renamed aside, the verified scratch database takes its name, the documents are moved into
 *      place, and every one of those steps is written to a journal *before* it is attempted, so a process that dies between two of them can be
 *      resolved by the next one instead of guessed at;
 *   3. the previous database is kept, under a name that says what it is. It is the way back and the evidence that this was a restore rather than a
 *      wipe - and a restore that fails after the swap is rolled back to it automatically, because "half-restored" is worse than "not restored";
 *   4. the restored installation comes up armed as recovered (the session epoch moves, so every token minted before the restore is refused) and is
 *      activated in the same operation, with the operator and the reason the person gave in the product. Activation is deliberate rather than absent:
 *      on replacement hardware the read-only window is what stops two hosts taking writes, and on this machine there is no second host - the previous
 *      database has been renamed aside and its connections closed - so leaving the clinic read-only would be a fence with nothing behind it.
 *
 * What this module deliberately does not do: it does not decide whether a restore may happen (the product asks with a person's name on it, and the
 * service validates the archive, the key and the target), it does not run a scheduled backup (a restore holds the service for its whole duration and
 * the loop skips the slot - the one backup it does run is the pre-restore copy of the data as it is now, recorded on this restore), and it never deletes
 * the previous database or the documents it moved aside.
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

import { readInstalledVersion } from '../cli/update/machine';
import { buildChildEnv, realVersion, toBashPath, type RecoveryConfig } from './config';
import type { SpawnFn } from './exec';
import { runBackup } from './run';
import type { Logger } from './service';
import type { AttemptScope } from './state';

/** Where a restore has got to. `completed`, `rolled-back` and `failed` are the terminal ones; everything else is a step a crash can interrupt. */
export const RESTORE_PHASES = ['staging', 'verified', 'swapping', 'swapped', 'migrating', 'verifying', 'completed', 'rolled-back', 'failed'] as const;
export type RestorePhase = (typeof RESTORE_PHASES)[number];

/**
 * The steps, in the order they are attempted. The journal holds the ones that succeeded, which is what makes the state machine resolvable: a journal
 * that says `live-renamed-aside` and nothing after it means the live name is free and the previous database is under its aside name.
 */
export const RESTORE_STEPS = [
  'scratch-created',
  'documents-staged',
  'restored-and-verified',
  'pre-restore-backup',
  'writers-stopped',
  'writers-started',
  'live-connections-closed',
  'live-renamed-aside',
  'scratch-renamed-into-place',
  'live-accepts-connections',
  'documents-permissions',
  'documents-swapped',
  'schema-current',
  'schema-migrating',
  'schema-migrated',
  'schema-unchecked',
  'verified',
  'activated',
  'rolled-back-documents',
  'rolled-back-database',
] as const;
export type RestoreStepName = (typeof RESTORE_STEPS)[number];

export interface RestoreStep {
  name: RestoreStepName;
  at: string;
  detail: string | null;
}

export interface RestoreNames {
  live_database: string;
  aside_database: string;
  scratch_database: string;
  uploads_dir: string;
  aside_uploads_dir: string;
  staging_dir: string;
}

export interface RestoreRecord {
  version: 1;
  restore_id: string;
  request_id: string;
  artifact: string;
  point_in_time: string;
  operator: string;
  reason: string;
  requested_by: string | null;
  started_at: string;
  finished_at: string | null;
  phase: RestorePhase;
  outcome: 'completed' | 'rolled-back' | 'failed' | null;
  /** A code, so a screen can group outcomes without parsing prose. */
  reason_code: string | null;
  detail: string | null;
  /** What the operator does next. Every failure path carries one, in the same words a refusal does. */
  next_step: string | null;
  names: RestoreNames;
  steps: RestoreStep[];
  /**
   * The version that took the backup, as the manifest inside the archive says it. Null when the manifest does not say - an archive written before the
   * backup carried a version at all - and never guessed from the point in time.
   */
  backup_version?: string | null;
  /** The version this installation is at, from the record the setup writes: the same source the update gate reads. */
  installed_version?: string | null;
  /** Documents that arrived after the backup, counted before the documents were moved aside. Null when it was not counted. */
  documents_since_backup: number | null;
  /** Whether the API answered its liveness route after the swap. Recorded, never a gate: a stopped API is not evidence about the data. */
  api_ready: boolean | null;
  /** What the disk had to hold, and what it had, measured before anything was written. Null when the restore never got that far. */
  space: RestoreSpace | null;
  /**
   * T092, owner decision 2026-12-26: a backup of the data as it is *now*, taken before the swap. The restore still replaces the live database - the
   * owner's position is that data after a broken backup point has no meaning to merge - but the newest data is then in an archive as well as in the
   * copy the swap keeps, which is the answer to the one case his reasoning does not cover: a healthy database somebody damaged with a delete or a bad
   * import. A backup that fails never blocks the restore; the record says it failed, and the aside copy is still kept.
   */
  pre_restore_backup: PreRestoreBackup | null;
}

export interface PreRestoreBackup {
  attempt_id: string;
  /** `running` until the backup returns, so an attempt a killed process began is still in the record; `success`/`failed` once it has. */
  outcome: string;
  reason: string | null;
  detail: string | null;
  started_at: string;
  /** Null while `outcome` is `running`, and null forever if the process died there: the attempt is the record, not the result. */
  finished_at: string | null;
}

/**
 * The space a restore needs before it starts, and what was free when it looked.
 *
 * Two copies are made and neither is a rename: the database is restored into a second database on the same PostgreSQL, and the documents are decrypted
 * into a staging directory before they replace the live one. Both land on the clinic's own disks, and a disk that fills halfway through is the case a
 * journal cannot undo - there is nothing to rename back, only a half-written copy to remove. So the numbers are measured first and a restore that cannot
 * fit is refused while the clinic is still whole.
 *
 * `free_bytes: null` is not a pass: it means this filesystem would not answer, and the record says so. The restore then proceeds and relies on the
 * staging failure, which is safe - a failed copy leaves the live documents and database untouched - but it is not the same claim as a measured one.
 */
export interface RestoreSpace {
  database_required_bytes: number | null;
  database_free_bytes: number | null;
  database_path: string | null;
  documents_required_bytes: number | null;
  documents_free_bytes: number | null;
  documents_path: string | null;
  sufficient: boolean | null;
}

/** The database is restored into a second copy that is usually larger than the live one (a backup carries rows since deleted), so the live size is scaled. */
export const DATABASE_SPACE_FACTOR = 1.5;
export const DATABASE_SPACE_MARGIN_BYTES = 256 * 1024 * 1024;
export const DOCUMENTS_SPACE_MARGIN_BYTES = 64 * 1024 * 1024;

export interface SqlResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** The owner connection for the statements that rename databases, and the application role for the check that reads the restored copy. */
/**
 * `owner` is a connection to the live database - it is the only one that can measure it, read its settings and end its sessions. `maintenance` is a
 * connection to the `postgres` database on the same server, and it is the only one that can freeze, rename or unfreeze the live database: PostgreSQL
 * refuses `ALLOW_CONNECTIONS false` and `RENAME` for the database the session is connected to, which is a fact this module learned from a real server
 * rather than from a fake one. `app` is the application role, used for the one check that must read the clinic's data the way the clinic does.
 */
export type RestoreSql = (statement: string, role: 'owner' | 'app' | 'maintenance') => Promise<SqlResult>;

export interface RestoreInput {
  request_id: string;
  /** `<kind>/<stamp>.dump.age`, as the product saw it in the published index. */
  artifact: string;
  operator: string;
  reason: string;
  requested_by: string | null;
  point_in_time: string;
}

/**
 * #1034: the clinic's own processes - the API, the workers and the gateway - which is where the connection pool that breaks a rename lives.
 *
 * `stop` resolves only when the services are actually stopped: `sc.exe stop` is a request, and the whole defect this exists for is a rename
 * that landed under a pool which was still open a moment later. A writer that will not stop is a refusal, not something to work around.
 */
export interface Writers {
  stop: () => Promise<{ ok: true } | { ok: false; detail: string }>;
  /** Answers which services did not come back, so the journal can name them instead of claiming a start that did not happen. */
  start: () => Promise<{ ok: true } | { ok: false; detail: string }>;
}

export interface RestoreDeps {
  config: RecoveryConfig;
  env: NodeJS.ProcessEnv;
  spawn: SpawnFn;
  sql: RestoreSql;
  now: () => Date;
  log: Logger;
  /** Answers whether the API is serving. Best effort: `null` when it could not be asked. */
  apiReady?: () => Promise<boolean | null>;
  /**
   * Stops and starts the clinic's processes around the restore. Optional: the rehearsal and the tests have no services to control, and a caller
   * that omits it gets the old behaviour exactly. A caller that supplies it gets the fence the master plan requires - the checkpoint has to be
   * taken with every writer stopped, which is why this spans the whole restore and not only the swap.
   */
  writers?: Writers;
  /** Free bytes on a volume. Overridable so the space refusal can be exercised without filling a disk. */
  freeBytes?: (target: string) => number | null;
  newId?: () => string;
}

/** A restore may name a file only in the two directories the backup writes, and only a dump. */
export const ARTIFACT_PATTERN = /^(hourly|daily)\/\d{8}T\d{6}Z\.dump\.age$/;

/** A database identifier this module is willing to put in a statement. The names are built here, so this is a check rather than a sanitiser. */
export const IDENTIFIER_PATTERN = /^[a-z0-9_]{1,63}$/;

const quoteIdent = (name: string): string => `"${name.replace(/"/g, '""')}"`;

const stamp = (date: Date): string => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

/** `<20261223T100000Z>` out of `hourly/20261223T100000Z.dump.age`, or null when the name does not carry one. */
export const pointInTimeOf = (artifact: string): Date | null => {
  const match = /\/(\d{8}T\d{6})Z\.dump\.age$/.exec(artifact);
  if (!match) return null;
  const value = match[1];
  return new Date(
    Date.UTC(
      Number(value.slice(0, 4)),
      Number(value.slice(4, 6)) - 1,
      Number(value.slice(6, 8)),
      Number(value.slice(9, 11)),
      Number(value.slice(11, 13)),
      Number(value.slice(13, 15)),
    ),
  );
};

export const restoreDirectory = (config: RecoveryConfig): string => path.join(config.recoveryDir, 'restore');
export const restoreJournalPath = (config: RecoveryConfig): string => path.join(restoreDirectory(config), 'journal.json');
export const restoreRecordsDirectory = (config: RecoveryConfig): string => path.join(config.recoveryDir, 'restores');

export const readJournal = (config: RecoveryConfig): { record: RestoreRecord | null; error: string | null } => {
  const file = restoreJournalPath(config);
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { record: null, error: null };
    return { record: null, error: `the restore journal at ${file} could not be read: ${(error as Error).message}` };
  }
  try {
    const parsed = JSON.parse(raw) as RestoreRecord;
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) return { record: null, error: `${file} is not a version 1 restore journal` };
    return { record: parsed, error: null };
  } catch (error) {
    return { record: null, error: `${file} could not be parsed: ${(error as Error).message}` };
  }
};

/** Temp-then-rename, like every other file the service writes: a machine that loses power comes back with the previous journal, not half of one. */
export const writeJournal = (config: RecoveryConfig, record: RestoreRecord): void => {
  const file = restoreJournalPath(config);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  fs.renameSync(temporary, file);
};

/** The journal becomes the record: the same document, filed under the restore's own id, and the journal is removed so the next restore starts clean. */
export const archiveJournal = (config: RecoveryConfig, record: RestoreRecord): string => {
  const directory = restoreRecordsDirectory(config);
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, `${record.restore_id}.json`);
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  fs.renameSync(temporary, file);
  try {
    fs.rmSync(restoreJournalPath(config), { force: true });
  } catch {
    // The journal is already gone: the record is what a person reads, and a leftover journal would be resolved by `resolveInterrupted` as terminal.
  }
  return file;
};

/** The newest records, newest first, for the published index the product reads. A record that does not parse is skipped rather than shown wrong. */
export const listRecords = (config: RecoveryConfig, limit = 10): RestoreRecord[] => {
  const directory = restoreRecordsDirectory(config);
  let names: string[];
  try {
    names = fs.readdirSync(directory).filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }
  const records: RestoreRecord[] = [];
  for (const name of names) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8')) as RestoreRecord;
      if (parsed && parsed.version === 1 && typeof parsed.restore_id === 'string') records.push(parsed);
    } catch {
      continue;
    }
  }
  return records.sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, limit);
};

const isTerminal = (phase: RestorePhase): boolean => phase === 'completed' || phase === 'rolled-back' || phase === 'failed';

const has = (record: RestoreRecord, step: RestoreStepName): boolean => record.steps.some((entry) => entry.name === step);

/**
 * What the next process does with a journal it did not write.
 *
 * The rule is the archive's own state, not optimism: a verified scratch database that only needs renaming is rolled **forward**, because rolling
 * forward cannot lose anything the clinic still has (the previous database is aside, untouched, until the last step) and rolling back a restore the
 * person asked for would leave them with the data they were trying to replace. Anything short of a verified archive is rolled **back**, because a
 * swap without a proved backup is exactly the half-restored clinic this whole design exists to prevent.
 */
export const resumePlan = (record: RestoreRecord): 'roll-forward' | 'roll-back' | 'clean-up' => {
  if (isTerminal(record.phase)) return 'clean-up';
  // A schema migration that was started and not recorded as finished is rolled **back**, before any of the roll-forward rules below read the swap's
  // steps. The previous database is aside and untouched, and a restored copy whose schema nobody finished bringing up is not a copy to activate: the
  // clinic keeps the data it had, and the record says why. The alternative is a running clinic whose code and schema disagree.
  if (has(record, 'schema-migrating') && !has(record, 'schema-migrated')) return 'roll-back';
  if (has(record, 'scratch-renamed-into-place')) return 'roll-forward';
  if (has(record, 'restored-and-verified') && has(record, 'live-renamed-aside')) return 'roll-forward';
  if (has(record, 'live-renamed-aside')) return 'roll-back';
  return 'clean-up';
};

export interface RestoreNamesInput {
  ownerUrl: string;
  at: Date;
}

/**
 * The names a restore works with. The aside name is the live name plus a stamp, truncated so the whole identifier stays inside PostgreSQL's 63-byte
 * limit - a name that is silently shortened by the server is a name the rollback would not find.
 */
export const restoreNames = (input: RestoreNamesInput & { uploadsDir: string; stagingDir: string }): RestoreNames => {
  const parsed = new URL(input.ownerUrl);
  const live = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!IDENTIFIER_PATTERN.test(live)) throw new Error(`the live database name "${live}" is not a plain identifier, so a restore will not touch it`);
  const at = stamp(input.at).toLowerCase();
  const suffix = `__pre_restore_${at}`;
  const aside = `${live.slice(0, 63 - suffix.length)}${suffix}`;
  const scratch = `clinic_restore_${at}`;
  if (!IDENTIFIER_PATTERN.test(aside) || !IDENTIFIER_PATTERN.test(scratch)) throw new Error('the restore database names could not be built as plain identifiers');
  return {
    live_database: live,
    aside_database: aside,
    scratch_database: scratch,
    uploads_dir: input.uploadsDir,
    aside_uploads_dir: `${input.uploadsDir}.pre-restore-${at}`,
    staging_dir: input.stagingDir,
  };
};

const lastLine = (text: string): string | null => {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return lines.length === 0 ? null : lines[lines.length - 1];
};

/** The archive's own name, and the manifest beside it: `restore.sh` refuses without one, and a restore that cannot verify proves nothing. */
export const archiveFiles = (targetWindowsPath: string, artifact: string): { dump: string; manifest: string } => {
  const dump = path.join(targetWindowsPath, ...artifact.split('/'));
  return { dump, manifest: dump.replace(/\.dump\.age$/, '.manifest.json.age') };
};

const directoryBytes = (directory: string): number => {
  let total = 0;
  const visit = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {
          // A file that vanished between the listing and the stat is not one this restore has to make room for.
        }
      }
    }
  };
  try {
    visit(directory);
  } catch {
    return 0;
  }
  return total;
};

/** Free bytes on the volume holding `target`, or null when this filesystem will not say. */
export const freeBytes = (target: string): number | null => {
  try {
    const stats = fs.statfsSync(target);
    return Number(stats.bsize) * Number(stats.bavail);
  } catch {
    return null;
  }
};

/**
 * Ask the disk before asking the person to wait. The database half is measured through PostgreSQL's own size for the live database and its own data
 * directory, because that is the volume the second copy lands on - not the volume this process happens to be running from.
 */
export const checkSpace = async (deps: RestoreDeps, files: { dump: string; manifest: string }, names: RestoreNames): Promise<{ ok: true; space: RestoreSpace } | { ok: false; space: RestoreSpace; reason: string; detail: string; nextStep: string }> => {
  const size = await deps.sql('SELECT pg_database_size(current_database())', 'owner');
  const liveBytes = size.code === 0 ? Number((lastLine(size.stdout) ?? '').trim()) : NaN;
  const dataDir = await deps.sql("SELECT current_setting('data_directory')", 'owner');
  const dataPath = dataDir.code === 0 ? (lastLine(dataDir.stdout) ?? '').trim() : '';

  const free = deps.freeBytes ?? freeBytes;
  const documentsRequired = directoryBytes(path.join(deps.config.targetWindowsPath ?? '', 'files')) + DOCUMENTS_SPACE_MARGIN_BYTES;
  const space: RestoreSpace = {
    database_required_bytes: Number.isFinite(liveBytes) ? Math.ceil(liveBytes * DATABASE_SPACE_FACTOR) + DATABASE_SPACE_MARGIN_BYTES : null,
    database_free_bytes: dataPath === '' ? null : free(dataPath),
    database_path: dataPath === '' ? null : dataPath,
    documents_required_bytes: documentsRequired,
    documents_free_bytes: free(deps.config.recoveryDir),
    documents_path: deps.config.recoveryDir,
    sufficient: null,
  };

  const databaseShort = space.database_required_bytes !== null && space.database_free_bytes !== null && space.database_free_bytes < space.database_required_bytes;
  const documentsShort = space.documents_free_bytes !== null && space.documents_free_bytes < documentsRequired;
  if (space.database_required_bytes !== null && space.database_free_bytes !== null && space.documents_free_bytes !== null) space.sufficient = !databaseShort && !documentsShort;

  if (databaseShort) {
    return {
      ok: false,
      space,
      reason: 'insufficient-space',
      detail: `PostgreSQL's data directory (${space.database_path}) has ${Math.round((space.database_free_bytes ?? 0) / 1024 / 1024)} MB free and the restored copy needs about ${Math.round((space.database_required_bytes ?? 0) / 1024 / 1024)} MB`,
      nextStep: 'Free space on the disk PostgreSQL keeps its data on, then start the restore again. Nothing has been changed.',
    };
  }
  if (documentsShort) {
    return {
      ok: false,
      space,
      reason: 'insufficient-space',
      detail: `the clinic's data disk (${space.documents_path}) has ${Math.round((space.documents_free_bytes ?? 0) / 1024 / 1024)} MB free and the documents need about ${Math.round(documentsRequired / 1024 / 1024)} MB to be staged`,
      nextStep: 'Free space on the disk that holds the clinic\'s data, then start the restore again. Nothing has been changed.',
    };
  }
  return { ok: true, space };
};

export const preflight = (deps: RestoreDeps, artifact: string): { ok: true; names: RestoreNames; files: { dump: string; manifest: string } } | { ok: false; reason: string; detail: string; nextStep: string } => {
  if (!ARTIFACT_PATTERN.test(artifact)) {
    return { ok: false, reason: 'artifact-invalid', detail: `"${artifact}" is not a backup this installation can restore`, nextStep: 'Choose one of the backups the product lists, and start again.' };
  }
  const target = deps.config.targetWindowsPath;
  if (!target) return { ok: false, reason: 'no-target', detail: 'this installation has no backup disk', nextStep: 'Set the backup destination on the Clinic data page first.' };
  const files = archiveFiles(target, artifact);
  if (!fs.existsSync(files.dump)) return { ok: false, reason: 'backup-missing', detail: `${files.dump} is not there`, nextStep: 'Attach the backup disk, or choose a backup that is on it.' };
  if (!fs.existsSync(files.manifest)) {
    return { ok: false, reason: 'manifest-missing', detail: `${files.manifest} is not beside the backup, so it cannot be verified`, nextStep: 'Choose another backup; this one cannot be proved before it replaces anything.' };
  }
  if (!deps.config.keyFile || !fs.existsSync(deps.config.keyFile)) {
    return { ok: false, reason: 'key-absent', detail: 'the private key that opens the backups is not in this machine', nextStep: 'Plug in the key media, then start the restore again.' };
  }
  const owner = (deps.config.env.DATABASE_MIGRATION_URL ?? '').trim();
  if (owner === '') return { ok: false, reason: 'no-owner-url', detail: 'the installation has no owner connection string', nextStep: 'Repair the installation: DATABASE_MIGRATION_URL is missing from Configuration\\.env.' };
  const at = deps.now();
  let names: RestoreNames;
  try {
    names = restoreNames({
      ownerUrl: owner,
      at,
      uploadsDir: deps.config.uploadsDir,
      stagingDir: path.join(restoreDirectory(deps.config), `${stamp(at).toLowerCase()}-documents`),
    });
  } catch (error) {
    return { ok: false, reason: 'names', detail: (error as Error).message, nextStep: 'This installation cannot be restored in place; use the documented recovery procedure instead.' };
  }
  return { ok: true, names, files };
};

/** Documents in the live uploads directory that are newer than the backup: what the person is about to lose from the file store, counted rather than guessed. */
export const countDocumentsSince = (uploadsDir: string, since: Date): number | null => {
  let total = 0;
  const visit = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile()) {
        try {
          if (fs.statSync(full).mtimeMs > since.getTime()) total += 1;
        } catch {
          // A file that vanished between the listing and the stat is not one we can count.
        }
      }
    }
  };
  try {
    if (!fs.existsSync(uploadsDir)) return 0;
    visit(uploadsDir);
    return total;
  } catch {
    return null;
  }
};

interface RunState {
  record: RestoreRecord;
}

const step = (deps: RestoreDeps, state: RunState, name: RestoreStepName, detail: string | null = null): void => {
  state.record.steps.push({ name, at: deps.now().toISOString(), detail });
  writeJournal(deps.config, state.record);
  deps.log('restore_step', { restore_id: state.record.restore_id, step: name, detail });
};

const finish = (deps: RestoreDeps, state: RunState, phase: RestorePhase, outcome: RestoreRecord['outcome'], fields: { reason_code?: string | null; detail?: string | null; next_step?: string | null }): RestoreRecord => {
  state.record.phase = phase;
  state.record.outcome = outcome;
  state.record.finished_at = deps.now().toISOString();
  state.record.reason_code = fields.reason_code ?? null;
  state.record.detail = fields.detail ?? null;
  state.record.next_step = fields.next_step ?? null;
  writeJournal(deps.config, state.record);
  deps.log('restore_finished', { restore_id: state.record.restore_id, phase, outcome, reason: state.record.reason_code });
  return state.record;
};

/** One child, with its deadline. The restore's own bound, because a restore of a dump cannot legitimately take longer than producing it. */
const run = async (deps: RestoreDeps, input: { file: string; args: string[]; timeoutMs: number; env?: NodeJS.ProcessEnv }) =>
  deps.spawn({ file: input.file, args: input.args, env: input.env ?? buildChildEnv(deps.config, deps.env), timeoutMs: input.timeoutMs });

const dropScratch = async (deps: RestoreDeps, names: RestoreNames): Promise<void> => {
  // FORCE, because a crashed earlier attempt may have left a session on it: a scratch database nobody can drop is a disk filling up quietly.
  await deps.sql(`DROP DATABASE IF EXISTS ${quoteIdent(names.scratch_database)} WITH (FORCE)`, 'owner');
};

/**
 * Does this database exist on the server? The journal says what was *attempted*; after a crash between a statement and the line that records it, only
 * the server can say what happened. Every resume path asks this rather than trusting the last line it wrote.
 */
const databaseExists = async (deps: RestoreDeps, name: string): Promise<boolean> => {
  if (name === '') return false;
  // `pg_database` is cluster-wide, and this is asked while the live database may be frozen - so it goes through the maintenance connection.
  const result = await deps.sql(`SELECT 1 FROM pg_database WHERE datname = ${literal(name)}`, 'maintenance');
  return result.code === 0 && (lastLine(result.stdout) ?? '').trim() === '1';
};

/** Is the database under the live name the one that was restored? The armed row is the marker `restore.sh` wrote into that copy. */
const liveIsRestoredCopy = async (deps: RestoreDeps): Promise<boolean> => {
  const armed = await deps.sql('SELECT "mode" FROM "installation_states" LIMIT 1', 'app');
  return armed.code === 0 && (lastLine(armed.stdout) ?? '').trim() === 'recovered';
};

/** The long part: a scratch database, the documents, and `restore.sh` - which verifies the result and arms it recovered before it returns. */
const stage = async (deps: RestoreDeps, state: RunState, files: { dump: string; manifest: string }): Promise<{ ok: true } | { ok: false; reason: string; detail: string; nextStep: string }> => {
  const { names } = state.record;
  try {
    await dropScratch(deps, names);
  } catch (error) {
    return { ok: false, reason: 'scratch-cleanup', detail: (error as Error).message, nextStep: 'Check that PostgreSQL is running, then start the restore again.' };
  }
  const create = await deps.sql(`CREATE DATABASE ${quoteIdent(names.scratch_database)}`, 'owner');
  if (create.code !== 0) {
    return { ok: false, reason: 'scratch-database', detail: lastLine(create.stderr) ?? lastLine(create.stdout) ?? `psql exited ${create.code}`, nextStep: 'The backup was not touched. Check that PostgreSQL is running and has free disk space, then start the restore again.' };
  }
  step(deps, state, 'scratch-created', names.scratch_database);
  state.record.phase = 'staging';
  writeJournal(deps.config, state.record);

  // Made here, in Node, and the failure named here. The script makes it too, and on the runner that call failed with a bare `Permission denied` while
  // this one had already succeeded a moment earlier in the same process - so the two disagree about something, and the only way to find out what is to
  // let each say its own error. Node's carries a code (EACCES, EPERM, ENOSPC) and the path; the shell's carried neither.
  try {
    fs.mkdirSync(names.staging_dir, { recursive: true });
  } catch (error) {
    return { ok: false, reason: 'staging', detail: `${names.staging_dir}: ${(error as Error).message}`, nextStep: 'The clinic was not changed. The staging directory is under Recovery and belongs to the service account; the message names what the account hit.' };
  }
  const target = deps.config.targetWindowsPath as string;
  const key = deps.config.keyFile as string;
  const documents = await run(deps, {
    file: deps.config.bashExe,
    args: [deps.config.restoreDocumentsScript, `${toBashPath(target)}/files/`, toBashPath(key), toBashPath(names.staging_dir)],
    timeoutMs: deps.config.restoreTimeoutMs,
  });
  if (documents.code !== 0) {
    // The destination in the detail, because the script's own message names the directory it could not create and the reader still needs to know which
    // one it was asked for - the first run of this stage failed with a path that looked like the installation root and could not be told apart from one.
    const said = lastLine(documents.stderr) ?? lastLine(documents.stdout) ?? `restore-documents.sh exited ${documents.code}`;
    return { ok: false, reason: 'documents', detail: `${names.staging_dir}: ${said}`, nextStep: 'The clinic was not changed. Check the key media is the one these backups were made with, then start again.' };
  }
  step(deps, state, 'documents-staged', names.staging_dir);

  const owner = (deps.config.env.DATABASE_MIGRATION_URL ?? '').trim();
  const identityKey = (deps.config.env.IDENTITY_KEY_FILE ?? '').trim();
  const scratchUrl = withDatabase(owner, names.scratch_database);
  const restore = await run(deps, {
    file: deps.config.bashExe,
    args: [
      deps.config.restoreScript,
      toBashPath(files.dump),
      '--key',
      toBashPath(key),
      '--target',
      scratchUrl,
      '--operator',
      state.record.operator,
      '--reason',
      state.record.reason,
      '--files',
      toBashPath(names.staging_dir),
      ...(identityKey === '' ? [] : ['--identity-key', toBashPath(identityKey)]),
    ],
    timeoutMs: deps.config.restoreTimeoutMs,
    env: {
      ...buildChildEnv(deps.config, deps.env),
      DB_APP_PASSWORD: deps.config.env.DB_APP_PASSWORD ?? '',
      DB_BYPASS_PASSWORD: deps.config.env.DB_BYPASS_PASSWORD ?? '',
      DB_STORE_PASSWORD: deps.config.env.DB_STORE_PASSWORD ?? '',
      APP_DIR: deps.config.appDir,
    },
  });
  if (restore.timedOut) {
    return { ok: false, reason: 'timeout', detail: `the restore outlived ${Math.round(deps.config.restoreTimeoutMs / 60000)} minutes`, nextStep: 'The clinic was not changed. Check the machine is not overloaded and that the disk has room, then start again.' };
  }
  if (restore.code !== 0) {
    return {
      ok: false,
      reason: 'verify-restore',
      detail: lastLine(restore.stderr) ?? lastLine(restore.stdout) ?? `restore.sh exited ${restore.code}`,
      nextStep: 'This backup did not verify, so nothing was replaced. Try an older backup, and read Recovery\\Logs for the line that failed.',
    };
  }
  // The version that took the backup, from the line `restore.sh` prints once it has the manifest open. Read here and not after the swap, because the
  // schema comparison below is about what this archive contains, and the operator's sentence about a refusal has to name where it came from.
  state.record.backup_version = backupVersionOf(restore.stdout);
  step(deps, state, 'restored-and-verified', `${names.scratch_database} verified against the manifest`);
  state.record.phase = 'verified';
  writeJournal(deps.config, state.record);
  return { ok: true };
};

/**
 * The statements a restore runs, through `psql` with the connection string as the last argument.
 *
 * The owner connection is the one that can rename databases and end other sessions; the application role is the one that can only read, which is what
 * makes the post-swap check evidence about the clinic's data rather than about the owner's. `psql` takes its options before the database name and a
 * build whose getopt does not permute - the Windows one - drops everything after it, which is why the URL is last and the flags are before it.
 */
export const restoreSql = (input: { config: RecoveryConfig; env: NodeJS.ProcessEnv; spawn: SpawnFn }): RestoreSql => async (statement, role) => {
  const owner = (input.config.env.DATABASE_MIGRATION_URL ?? '').trim();
  if (owner === '') return { code: null, stdout: '', stderr: 'DATABASE_MIGRATION_URL is missing from the installation\'s .env' };
  let url: string;
  if (role === 'maintenance') {
    // Same server and same credentials, a different database: the statements that freeze and rename the live database cannot be issued from a
    // session that is connected to it. `postgres` is the maintenance database every PostgreSQL cluster has.
    url = withDatabase(owner, 'postgres');
  } else if (role === 'owner') {
    url = libpqUrl(owner);
  } else {
    const parsed = new URL(libpqUrl(owner));
    parsed.username = 'clinic_app';
    parsed.password = input.config.env.DB_APP_PASSWORD ?? '';
    url = parsed.toString();
  }
  const result = await input.spawn({
    file: path.join(input.config.pgBinDir, process.platform === 'win32' ? 'psql.exe' : 'psql'),
    // `-A -t`, because the answers are read: every SELECT here takes the last line of stdout, and without them psql prints a table whose last line
    // is "(1 row)" - which is how the post-swap check would have read a restored database's mode as "not recovered" and rolled every good restore
    // back, and how the space check would have measured nothing. `deploy/backup/*.sh` reads its values the same way, for the same reason.
    args: ['-X', '-q', '-A', '-t', '-w', '-v', 'ON_ERROR_STOP=1', '-c', statement, url],
    env: buildChildEnv(input.config, input.env),
    timeoutMs: 60_000,
  });
  return { code: result.code, stdout: result.stdout, stderr: result.stderr };
};

/** libpq refuses Prisma's query parameters; every URL in the installation's `.env` carries `?schema=public`. */
export const libpqUrl = (url: string): string => {
  const parsed = new URL(url);
  for (const key of ['schema', 'connection_limit', 'pool_timeout', 'pgbouncer', 'statement_cache_size', 'socket_timeout']) parsed.searchParams.delete(key);
  return parsed.toString();
};

/** The target URL with another database name, keeping the role and the parameters libpq accepts. */
export const withDatabase = (url: string, database: string): string => {
  const parsed = new URL(libpqUrl(url));
  parsed.pathname = `/${database}`;
  return parsed.toString();
};

/**
 * A backup of the data as it is now, before the swap (T092, owner decision 2026-12-26).
 *
 * The restore replaces the live database; what it replaces is kept aside either way. This is the belt to that brace: the newest data ends up in an
 * archive on the backup disk as well, so "everything since the backup" is recoverable as a backup rather than only as a database an operator has to be
 * told about. It is deliberately not a gate - a clinic restores because its data is in trouble, and a backup that fails here is a fact to record, not a
 * reason to refuse the restore it was meant to protect.
 */
const takePreRestoreBackup = async (deps: RestoreDeps, state: RunState): Promise<void> => {
  const attemptId = crypto.randomUUID();
  const startedAt = deps.now();
  // On disk before the backup is launched, not after it returns. A process killed while `backup.sh` runs is the case this record exists for, and it was
  // the one case that left nothing behind: the journal now says an attempt began, and a reader can tell "started, never finished" from "never taken".
  state.record.pre_restore_backup = {
    attempt_id: attemptId,
    outcome: 'running',
    reason: null,
    detail: null,
    started_at: startedAt.toISOString(),
    finished_at: null,
  };
  writeJournal(deps.config, state.record);
  let outcome = 'failed';
  let reason: string | null = 'not-run';
  let detail: string | null = null;
  try {
    const attempt = await runBackup(
      {
        bash: deps.config.bashExe,
        script: deps.config.backupScript,
        args: [],
        env: buildChildEnv(deps.config, deps.env),
        timeoutMs: deps.config.backupTimeoutMs,
        now: deps.now,
        startedAt,
        daily: false,
        attemptId,
        target: deps.config.targetWindowsPath,
      },
      deps.spawn,
    );
    outcome = attempt.outcome;
    reason = attempt.reason;
    detail = attempt.detail;
  } catch (error) {
    // A backup that cannot even be started is recorded, not thrown: the restore the person asked for is still the thing to finish.
    detail = (error as Error).message;
  }
  state.record.pre_restore_backup = {
    attempt_id: attemptId,
    outcome,
    reason,
    detail,
    started_at: startedAt.toISOString(),
    finished_at: deps.now().toISOString(),
  };
  writeJournal(deps.config, state.record);
  step(deps, state, 'pre-restore-backup', `${outcome}${reason ? ` (${reason})` : ''}`);
};

/** The swap. Each statement is journaled after it succeeds, so the journal always says which of them have happened. */
const swapDatabase = async (deps: RestoreDeps, state: RunState): Promise<{ ok: true } | { ok: false; reason: string; detail: string; nextStep: string }> => {
  const { names } = state.record;
  state.record.phase = 'swapping';
  writeJournal(deps.config, state.record);

  const deny = await deps.sql(`ALTER DATABASE ${quoteIdent(names.live_database)} WITH ALLOW_CONNECTIONS false`, 'maintenance');
  if (deny.code !== 0) {
    return { ok: false, reason: 'freeze', detail: lastLine(deny.stderr) ?? `psql exited ${deny.code}`, nextStep: 'The clinic was not changed. Check the owner connection in Configuration\\.env, then start again.' };
  }
  // The connections that were open are what would keep the rename from happening; terminating them is the write freeze made real.
  const killed = await deps.sql(
    `SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = ${literal(names.live_database)} AND pid <> pg_backend_pid()`,
    // From the maintenance connection, not from the live database: once connections are disallowed a new session cannot reach the live database at
    // all, so a terminate issued from there would fail with "not currently accepting connections" - which is what a real server did.
    'maintenance',
  );
  if (killed.code !== 0) {
    await deps.sql(`ALTER DATABASE ${quoteIdent(names.live_database)} WITH ALLOW_CONNECTIONS true`, 'maintenance');
    return { ok: false, reason: 'connections', detail: lastLine(killed.stderr) ?? `psql exited ${killed.code}`, nextStep: 'The clinic was not changed. Check the owner connection can end other sessions, then start again.' };
  }
  step(deps, state, 'live-connections-closed', (lastLine(killed.stdout) ?? '0') + ' connection(s) closed');

  const aside = await deps.sql(`ALTER DATABASE ${quoteIdent(names.live_database)} RENAME TO ${quoteIdent(names.aside_database)}`, 'maintenance');
  if (aside.code !== 0) {
    await deps.sql(`ALTER DATABASE ${quoteIdent(names.live_database)} WITH ALLOW_CONNECTIONS true`, 'maintenance');
    return { ok: false, reason: 'rename-aside', detail: lastLine(aside.stderr) ?? `psql exited ${aside.code}`, nextStep: 'The clinic was not changed. Something reconnected during the swap; start the restore again.' };
  }
  // The freeze travels with the database it was set on, so the copy that is now aside is frozen too - and a copy nobody can open is not "the way
  // back", it is a file. A real server showed this: the kept database answered "not currently accepting connections". The aside copy is unfrozen
  // immediately, while the restored copy takes the live name and stays frozen until the moment it is allowed to accept connections.
  const asideAllow = await deps.sql(`ALTER DATABASE ${quoteIdent(names.aside_database)} WITH ALLOW_CONNECTIONS true`, 'maintenance');
  if (asideAllow.code !== 0) {
    return { ok: false, reason: 'aside-frozen', detail: lastLine(asideAllow.stderr) ?? `psql exited ${asideAllow.code}`, nextStep: 'The previous database is in place but cannot be opened; start the restore again so the swap is completed.' };
  }
  step(deps, state, 'live-renamed-aside', names.aside_database);

  const into = await deps.sql(`ALTER DATABASE ${quoteIdent(names.scratch_database)} RENAME TO ${quoteIdent(names.live_database)}`, 'maintenance');
  if (into.code !== 0) {
    return { ok: false, reason: 'rename-into-place', detail: lastLine(into.stderr) ?? `psql exited ${into.code}`, nextStep: 'The previous database is in place under its timestamped name and the restore can be started again.' };
  }
  step(deps, state, 'scratch-renamed-into-place', names.live_database);

  const allow = await deps.sql(`ALTER DATABASE ${quoteIdent(names.live_database)} WITH ALLOW_CONNECTIONS true`, 'maintenance');
  if (allow.code !== 0) {
    return { ok: false, reason: 'unfreeze', detail: lastLine(allow.stderr) ?? `psql exited ${allow.code}`, nextStep: 'The restored database is in place but not accepting connections; start the restore again so the swap is completed.' };
  }
  step(deps, state, 'live-accepts-connections', null);
  state.record.phase = 'swapped';
  writeJournal(deps.config, state.record);
  return { ok: true };
};

/**
 * The remaining half of the swap, for a journal that died between the two renames: the verified scratch database takes the live name, and the live
 * name accepts connections again. Idempotent, because a resume may run it after a crash at either statement.
 */
const completeSwap = async (deps: RestoreDeps, state: RunState): Promise<{ ok: true } | { ok: false; reason: string; detail: string; nextStep: string }> => {
  const { names } = state.record;
  if (!has(state.record, 'scratch-renamed-into-place')) {
    const into = await deps.sql(`ALTER DATABASE ${quoteIdent(names.scratch_database)} RENAME TO ${quoteIdent(names.live_database)}`, 'maintenance');
    if (into.code !== 0) {
      // The rename may have succeeded before the process died, leaving the journal one line behind reality. The server settles it: the live name
      // exists, the scratch does not, and the database under the live name is the restored one. The unfreeze comes first, because the check reads a
      // table inside the live database and a frozen database cannot be read.
      await deps.sql(`ALTER DATABASE ${quoteIdent(names.live_database)} WITH ALLOW_CONNECTIONS true`, 'maintenance');
      const liveExists = await databaseExists(deps, names.live_database);
      const scratchExists = await databaseExists(deps, names.scratch_database);
      if (!(liveExists && !scratchExists && (await liveIsRestoredCopy(deps)))) {
        return { ok: false, reason: 'rename-into-place', detail: lastLine(into.stderr) ?? `psql exited ${into.code}`, nextStep: 'The previous database is in place under its timestamped name and the restore can be started again.' };
      }
      deps.log('restore_rename_already_done', { live: names.live_database });
    }
    step(deps, state, 'scratch-renamed-into-place', names.live_database);
  }
  if (!has(state.record, 'live-accepts-connections')) {
    const allow = await deps.sql(`ALTER DATABASE ${quoteIdent(names.live_database)} WITH ALLOW_CONNECTIONS true`, 'maintenance');
    if (allow.code !== 0) {
      return { ok: false, reason: 'unfreeze', detail: lastLine(allow.stderr) ?? `psql exited ${allow.code}`, nextStep: 'The restored database is in place but not accepting connections; start the restore again so the swap is completed.' };
    }
    step(deps, state, 'live-accepts-connections', null);
  }
  state.record.phase = 'swapped';
  writeJournal(deps.config, state.record);
  return { ok: true };
};

const literal = (value: string): string => `'${value.replace(/'/g, "''")}'`;

/**
 * The permissions of the directory the swap moved aside, copied onto the directory that took its name.
 *
 * The staged directory is created by this service under `Recovery`, so it carries Recovery's entries and not the installation's `Uploads` set. Run
 * 52097131589 restored a clinic successfully and then answered `/health/ready` with `failing:["storage"]` for three minutes, because the API could not
 * write the directory that had replaced the clinic's own - a clinic that cannot save a document, reported by nothing else.
 *
 * The DACL is copied from the directory that was just renamed aside rather than rebuilt from the installer's rules: that makes the new directory the old
 * one's twin, including anything a clinic has customised, and it keeps this file from carrying a second copy of the install's permission list that can
 * drift from the first. The service created the staged directory, so it is its owner and holds WRITE_DAC on it; it holds read on the directory it
 * renamed aside, which carries READ_CONTROL. Both are asserted by the read-back below rather than assumed.
 */
const copyDocumentsAcl = async (deps: RestoreDeps, from: string, to: string): Promise<{ ok: true } | { ok: false; detail: string }> => {
  const quote = (value: string): string => `'${value.replace(/'/g, "''")}'`;
  // The access rules only. A full SDDL carries the owner and the group as well, and setting an owner the caller does not hold SeRestorePrivilege for is
  // refused - which is what the first attempt at this did (run 52100962142). The rules are what the clinic's permissions are.
  const sections = '[System.Security.AccessControl.AccessControlSections]::Access';
  const command = [
    `$source = Get-Acl -LiteralPath ${quote(from)}`,
    `$rules = $source.GetSecurityDescriptorSddlForm(${sections})`,
    `$target = Get-Acl -LiteralPath ${quote(to)}`,
    `$target.SetSecurityDescriptorSddlForm($rules, ${sections})`,
    `Set-Acl -LiteralPath ${quote(to)} -AclObject $target`,
    `$landed = (Get-Acl -LiteralPath ${quote(to)}).GetSecurityDescriptorSddlForm(${sections})`,
    `if ($landed -ne $rules) { Write-Error ('the DACL did not land on the directory that took the name: ' + $landed); exit 3 }`,
  ].join('; ');
  const result = await run(deps, { file: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command', command], timeoutMs: 60_000 });
  if (result.code === 0) return { ok: true };
  // PowerShell writes an error record over several lines and the last one is `+ FullyQualifiedErrorId`, which says nothing about the cause. The first
  // line that is not one of those decorations is the one worth keeping.
  const said =
    (result.stderr || result.stdout)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line !== '' && !line.startsWith('+') && !line.startsWith('At line')) ?? `powershell exited ${result.code}`;
  return { ok: false, detail: `the documents were moved into place and their folder did not take the clinic's permissions: ${said}` };
};

/** Move the documents: the live directory aside, the staged one into its place. Two renames, because a copy is not a swap. */
const swapDocuments = async (deps: RestoreDeps, state: RunState): Promise<{ ok: true } | { ok: false; reason: string; detail: string; nextStep: string }> => {
  const { names } = state.record;
  const move = (from: string, to: string): string | null => {
    try {
      fs.renameSync(from, to);
      return null;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' && !fs.existsSync(from)) return null;
      return (error as Error).message;
    }
  };
  // The same boundary one level down: a crash between the second rename and the line that records it leaves the restored documents in place and the
  // clinic's own ones aside. Both directories present, nothing left to stage - the swap happened, and repeating it would move the restored documents
  // into a "failed restore" directory and put the old ones back over a good restore.
  if (!fs.existsSync(names.staging_dir) && fs.existsSync(names.aside_uploads_dir) && fs.existsSync(names.uploads_dir)) {
    step(deps, state, 'documents-swapped', names.aside_uploads_dir);
    return { ok: true };
  }
  const asideError = move(names.uploads_dir, names.aside_uploads_dir);
  if (asideError) {
    // What happened, and no remedy. Run 52006359251 failed here with EPERM because NTFS wants DELETE on the directory being renamed and the service is
    // granted read on Uploads, so "Close any open file" sent the reader to the wrong place for a failure no open file could cause. The other half of that
    // mistake is worth not repeating: naming the fix here would commit a shipped string to a design the owner has not chosen, and would tell a support
    // engineer to widen an ACL by hand on a customer's machine.
    return { ok: false, reason: 'documents-aside', detail: asideError, nextStep: 'The clinic was not changed: the database was rolled back and the documents were left where they were. The service is not allowed to rename the Uploads folder, so the restore could not move the documents aside.' };
  }
  const intoError = move(names.staging_dir, names.uploads_dir);
  if (intoError) {
    // 079 (#905): the move back is attempted once and its result is read, not assumed. On NTFS a rename needs DELETE on the directory being renamed, the
    // right is granted on `Uploads` alone, and a directory created by renaming does not carry it - so this can fail, and when it does there is no live
    // `Uploads` at all while the clinic's own documents sit aside. A message that says they were put back when they were not is the one thing a person
    // must never be told wrongly; one branch, two outcomes, both true.
    const backError = move(names.aside_uploads_dir, names.uploads_dir);
    if (backError !== null || !fs.existsSync(names.uploads_dir)) {
      return {
        ok: false,
        reason: 'documents-into-place',
        detail: `${intoError}; putting the clinic's own documents back failed: ${backError ?? 'the move reported success but the Uploads folder is not there'}`,
        nextStep: `The restored documents could not be moved into place and the clinic's own documents were NOT put back: there is no Uploads folder, and they are in ${names.aside_uploads_dir}. Follow the manual undo in docs/operations/clinic-recovery.md before the clinic is used.`,
      };
    }
    // #907's wording, kept: on this path `Uploads` was renamed aside and the staging rename failed, so no open file inside it can be the cause - the
    // sentence that sent the operator to look for one pointed away from the only thing that knows what the rename hit.
    return { ok: false, reason: 'documents-into-place', detail: intoError, nextStep: 'The clinic’s own documents were put back. The restored documents could not be put in place, and the message above is what the rename hit.' };
  }
  // The new directory is the old one's twin before anything else touches it, or the clinic has documents it cannot save (run 52097131589).
  const acl = await copyDocumentsAcl(deps, names.aside_uploads_dir, names.uploads_dir);
  if (!acl.ok) {
    return {
      ok: false,
      reason: 'documents-acl',
      detail: acl.detail,
      nextStep: 'The clinic\u2019s documents are in place and their folder kept the service\u2019s permissions, so the clinic cannot save a document. The restore has to be run again once the permissions are fixed.',
    };
  }
  step(deps, state, 'documents-permissions', names.uploads_dir);
  step(deps, state, 'documents-swapped', names.aside_uploads_dir);
  return { ok: true };
};

/**
 * The version that took a backup, as `restore.sh` prints it after it opens the manifest. Null when the line is not there (an archive whose manifest
 * carries no version, which is every backup taken before the backup recorded one) - never inferred from the artifact's name.
 */
export const backupVersionOf = (stdout: string): string | null => {
  const match = /^restore: backup taken by (.+)$/m.exec(stdout);
  if (!match) return null;
  const said = match[1].trim();
  if (said === '' || said === 'an installation that recorded no version') return null;
  // And a backup taken by an installation whose `.env` said `APP_VERSION=local` records that string, which reads as a version a person could look up and
  // is not one. It is the placeholder the settings template shipped, and a version nobody can compare is worse than the plain statement that the backup
  // records none - which is what the sentence built from this then says. Backups taken after the fix carry the installation's own version.
  return realVersion(said);
};

/**
 * The migrations the installed program carries, oldest first: the folder names `prisma migrate deploy` reads. Null when the program folder cannot be
 * read at all, which is a fact about the installation and not about the backup.
 */
export const installedMigrations = (config: RecoveryConfig): string[] | null => {
  const directory = path.join(config.appDir, 'prisma', 'migrations');
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return null;
  }
  // Every directory, whatever it is called. A migration is a directory that exists, and `0_init` - the baseline every database's history begins with -
  // does not start with a timestamp. Filtering by name shape dropped it, which made a perfectly ordinary backup look like one from a newer installation
  // and refused the restore. The lock file is a file, so it is not in this list at all.
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
};

/** The migrations the database under the live name has finished applying. Null when it did not answer. */
export const appliedMigrations = async (deps: RestoreDeps): Promise<string[] | null> => {
  const result = await deps.sql('SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY started_at', 'owner');
  if (result.code !== 0) return null;
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
};

/**
 * How the five schema commands are run, from the one file that owns their order (`deploy/windows/native/schema.ps1`, through the thin wrapper beside
 * it). The installed copy first, because it came in with the program that is running; the bundle's when the installation predates the wrapper, which is
 * the same preference the update's `migrating` phase has and for the same reason.
 */
export const schemaStepInvocation = (config: RecoveryConfig): { file: string; args: string[] } | null => {
  const candidates = [
    path.join(config.appDir, 'deploy', 'windows', 'native', 'schema-step.ps1'),
    path.join(config.bundleRoot, 'deploy', 'windows', 'native', 'schema-step.ps1'),
  ];
  const script = candidates.find((file) => fs.existsSync(file));
  if (script === undefined) return null;
  // `powershell`, by name, the way the update's own driver is started (`cli/update/cli.ts`): running a `.ps1` directly lets Windows pick the program
  // from the file association, which is a per-machine setting a clinic's computer may not have.
  return {
    file: 'powershell',
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-NodeExe', config.nodeExe, '-AppDir', config.appDir, '-EnvFile', config.envFile],
  };
};

/**
 * The restored database, brought up to the schema this installation runs.
 *
 * A backup carries the database as it was, and the database carries its own migration history: a backup taken before an update comes back at the older
 * schema, and the program that then serves it is the newer one. Left alone that is a silent downgrade under new code, so the difference is closed here,
 * through the same five commands the installer and the update run - and when it cannot be closed the restore is rolled back and the operator is told,
 * in the record they read, which version the backup came from and which version this installation is.
 *
 * Three answers, and the difference between them matters:
 *
 *   - the history cannot be read at all (no program folder, or the database did not answer): recorded as `schema-unchecked` and the restore carries on.
 *     A clinic restoring its data is not refused for a reason that is not about the data, and the record says plainly that the schema was not compared.
 *   - the backup is *newer* than the installation: refused. Its data is at migrations this program does not have, and no forward-only migration can
 *     undo that. Nothing is activated, and the previous database is put back.
 *   - the backup is older: the five commands run. Success is recorded with both versions; a failure is the refusal, with both versions in it.
 */
/**
 * The two halves of every sentence this step writes for a person. Each side names itself, because the reader has to tell which version the *backup* was
 * taken by from the version that is *installed* - a message that leaves the two indistinguishable, or that names one of them twice, is worse than none.
 */
const backupSide = (version: string | null | undefined): string => (version == null ? 'the backup records no version' : `the backup was taken by version ${version}`);
const installedSide = (version: string | null | undefined): string => (version == null ? 'this installation records no version' : `this installation is version ${version}`);

const migrate = async (deps: RestoreDeps, state: RunState): Promise<{ ok: true } | { ok: false; reason: string; detail: string; nextStep: string }> => {
  state.record.phase = 'migrating';
  const read = readInstalledVersion({ configurationDir: path.join(deps.config.dataRoot, 'Configuration'), installationDir: deps.config.appDir });
  const installedVersion = read.ok ? read.version : null;
  state.record.installed_version = installedVersion;
  const here = installedSide(installedVersion);
  const there = backupSide(state.record.backup_version);

  const installed = installedMigrations(deps.config);
  const applied = await appliedMigrations(deps);
  if (installed === null || applied === null) {
    const why = installed === null
      ? `the installed program carries no migrations to compare against (${path.join(deps.config.appDir, 'prisma', 'migrations')})`
      : 'the restored database did not answer for its applied migrations';
    // Recorded as a step, and the completed restore says so in the sentence the operator reads: "restored" must never be read as "verified against this
    // version" when the comparison did not happen.
    step(deps, state, 'schema-unchecked', why);
    return { ok: true };
  }

  const unknown = applied.filter((name) => !installed.includes(name));
  if (unknown.length > 0) {
    return {
      ok: false,
      reason: 'backup-newer',
      detail: `${there}, and its database is at ${unknown.join(', ')}: ${here} does not have those migrations, so this backup was taken by a newer installation than the one restoring it`,
      nextStep: 'The clinic is being put back on the data it had, unchanged. Restore this backup on an installation at the same version or newer, or restore a backup this version can read.',
    };
  }

  const missing = installed.filter((name) => !applied.includes(name));
  if (missing.length === 0) {
    step(deps, state, 'schema-current', here);
    return { ok: true };
  }

  step(deps, state, 'schema-migrating', `${missing.length} migration(s) behind ${here}: ${missing.join(', ')}`);
  const invocation = schemaStepInvocation(deps.config);
  if (invocation === null) {
    return {
      ok: false,
      reason: 'schema-step-missing',
      detail: `${there} and ${here}: the restored database is ${missing.length} migration(s) behind, and this machine carries no schema step to close the gap (looked for schema-step.ps1 beside the installed program and in the bundle)`,
      nextStep: 'The clinic is being put back on the data it had, unchanged. Report this: the installation is missing deploy/windows/native/schema-step.ps1.',
    };
  }
  const result = await run(deps, { ...invocation, timeoutMs: deps.config.restoreTimeoutMs });
  if (result.timedOut || result.code !== 0) {
    const said = result.timedOut
      ? `the schema step outlived ${Math.round(deps.config.restoreTimeoutMs / 60000)} minutes`
      : (lastLine(result.stderr) ?? lastLine(result.stdout) ?? `the schema step exited ${result.code}`);
    return {
      ok: false,
      reason: 'migrate',
      detail: `${there} and ${here}: bringing the restored database up to ${installedVersion === null ? 'this installation' : `version ${installedVersion}`} failed (${said})`,
      nextStep: 'The clinic is being put back on the data it had, unchanged. Update this installation to the version the backup came from, or restore a backup this version can read, then try again.',
    };
  }
  step(deps, state, 'schema-migrated', `${missing.length} migration(s) applied, from ${there} to ${here}`);
  return { ok: true };
};

/**
 * After the swap: the clinic's data answering as the application role, and the armed row that proves this database is the one that was restored rather
 * than one that happened to keep the name. The API's own answer is recorded beside it and is not a gate.
 */
const verify = async (deps: RestoreDeps, state: RunState): Promise<{ ok: true } | { ok: false; reason: string; detail: string; nextStep: string }> => {
  state.record.phase = 'verifying';
  writeJournal(deps.config, state.record);
  const armed = await deps.sql('SELECT "mode" FROM "installation_states" LIMIT 1', 'app');
  if (armed.code !== 0) {
    return { ok: false, reason: 'app-role', detail: lastLine(armed.stderr) ?? `psql exited ${armed.code}`, nextStep: 'The restored database does not answer as the application role, so it is being put back.' };
  }
  const mode = (lastLine(armed.stdout) ?? '').trim();
  if (mode !== 'recovered') {
    return { ok: false, reason: 'not-armed', detail: `the restored database reports installation mode "${mode || 'nothing'}"`, nextStep: 'The restored copy is not fenced as recovered, so it is being put back.' };
  }
  if (deps.apiReady) state.record.api_ready = await deps.apiReady();
  step(deps, state, 'verified', `installation mode ${mode}${state.record.api_ready === null ? '' : `, api ready ${state.record.api_ready}`}`);
  return { ok: true };
};

/** Activate the restored installation with the person's own name and reason: the fence was for a second host, and this machine has none. */
const activate = async (deps: RestoreDeps, state: RunState): Promise<{ ok: true } | { ok: false; reason: string; detail: string; nextStep: string }> => {
  const owner = (deps.config.env.DATABASE_MIGRATION_URL ?? '').trim();
  // T132: whether this restore is the clinic coming home or the clinic moving is decided by whether this machine holds the key for the identity
  // in the restored data, so the activation is handed the key file the installer put on this machine. Without it the activation refuses - it
  // cannot tell a restore from a move - and that refusal is the right answer, not a gap to paper over with a flag that says "same host".
  const identityKeyFile = (deps.config.env.IDENTITY_KEY_FILE ?? '').trim();
  const result = await run(deps, {
    file: deps.config.nodeExe,
    args: [
      path.join(deps.config.appDir, 'dist', 'cli', 'recovery-activate.js'),
      '--operator',
      state.record.operator,
      '--reason',
      state.record.reason,
      ...(identityKeyFile === '' ? [] : ['--identity-key', toBashPath(identityKeyFile)]),
    ],
    timeoutMs: deps.config.keyCheckTimeoutMs,
    env: { ...buildChildEnv(deps.config, deps.env), DATABASE_URL: owner },
  });
  // Exit 3 is the one code that means the clinic is live: the activation committed and the command could not finish reporting it. Reporting
  // that as a failed restore is what sends an operator to restore again onto a machine that is already serving, so it is recorded as
  // activated, with the command's own words as the detail.
  if (result.code === 3) {
    step(deps, state, 'activated', null);
    // The logger is a plain event sink, not a leveled one: the event name carries the severity.
    deps.log('restore.activated_unreported', {
      detail: lastLine(result.stderr) ?? lastLine(result.stdout) ?? 'recovery-activate exited 3',
    });
    return { ok: true };
  }
  if (result.code !== 0) {
    return { ok: false, reason: 'activation', detail: lastLine(result.stderr) ?? lastLine(result.stdout) ?? `recovery-activate exited ${result.code}`, nextStep: 'The restored data is in place and read-only. Run clinic-recovery activate on the machine, or start the restore again.' };
  }
  step(deps, state, 'activated', null);
  return { ok: true };
};

/**
 * Who is attached to a database, in words a record can be read with (#959).
 *
 * A count says a rollback failed; this says who was holding it. Run 52100962142 ended `rollback-incomplete` with "There are 5 other sessions using
 * the database" and nothing else, so the one question worth asking - whose sessions, doing what - could not be answered from the record at all.
 */
const attachedSessions = async (deps: RestoreDeps, database: string): Promise<string> => {
  const census = await deps.sql(
    `SELECT coalesce(nullif(application_name, ''), '(none)') || ' as ' || usename || ' on ' || datname FROM pg_stat_activity WHERE datname = ${literal(database)} AND pid <> pg_backend_pid() ORDER BY 1`,
    // The maintenance connection, for the same reason the swap uses it: a database that is frozen or mid-rename may refuse a session of its own.
    'maintenance',
  );
  if (census.code !== 0) return 'the sessions could not be listed: ' + (lastLine(census.stderr) ?? `psql exited ${census.code}`);
  const rows = census.stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '');
  if (rows.length === 0) return 'no session was attached by then';
  const counted = new Map<string, number>();
  for (const row of rows) counted.set(row, (counted.get(row) ?? 0) + 1);
  const named = [...counted.entries()].map(([row, times]) => (times > 1 ? `${row} (x${times})` : row));
  return `${rows.length} attached: ` + named.join('; ');
};

/**
 * End every session attached to a database, from the maintenance connection, and answer how many there were (#959).
 *
 * The swap already does this before its own rename, and a real server proved it there: it closed ten connections and the rename went through. The
 * rollback did not, which is why a restore that failed after the swap could not put the clinic back: the API it had just activated reconnected to
 * the restored copy within seconds, and `ALTER DATABASE ... RENAME TO` refuses while any other session is attached. `null` means the terminate itself
 * failed, which is not the same as nothing to end and is reported by the caller as no count rather than as zero.
 */
const endAttachedSessions = async (deps: RestoreDeps, database: string): Promise<number | null> => {
  const ended = await deps.sql(
    `SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = ${literal(database)} AND pid <> pg_backend_pid()`,
    'maintenance',
  );
  if (ended.code !== 0) return null;
  const count = Number.parseInt((lastLine(ended.stdout) ?? '').trim(), 10);
  return Number.isFinite(count) ? count : null;
};

/**
 * Put back what the swap moved. Reversed, step by step, so a rollback that is itself interrupted is resumable.
 *
 * It answers whether the clinic is back. A rollback that fails and says nothing is worse than no rollback: the record would read `rolled-back` about an
 * installation whose live name is empty, which is the one thing a person must never be told wrongly.
 */
const rollback = async (deps: RestoreDeps, state: RunState): Promise<{ ok: boolean; detail: string | null }> => {
  const { names } = state.record;
  if (has(state.record, 'documents-swapped')) {
    // 079 (#905): the swap back is not attempted, and it is not a rename. Moving a directory on NTFS needs DELETE on that directory; the right is
    // granted on `Uploads` alone, and a directory created by renaming does not carry that grant with it - so the move would fail at exactly the moment
    // a clinic is waiting to be put back. A rollback that reports the documents restored when they were not is the one thing a person must never be
    // told wrongly, so this says where the clinic's own documents are and leaves them there.
    step(deps, state, 'rolled-back-documents', `the clinic's own documents were not moved back; they are in ${names.aside_uploads_dir}`);
  }
  if (names.live_database === '') return { ok: true, detail: null };

  if (has(state.record, 'scratch-renamed-into-place')) {
    // #959: the swap closes the sessions it finds and then unfreezes the restored copy, so the API - which no restore ever stops - reconnects to it
    // within seconds. The rename below is refused while those sessions are attached, which is how a failed restore used to leave the clinic on the
    // restore's copy and call it `rollback-incomplete`. So the rollback ends them first, exactly as the swap does, from the maintenance connection.
    const ended = await endAttachedSessions(deps, names.live_database);
    const failed = `${names.live_database}__failed_restore_${stamp(deps.now()).toLowerCase()}`.slice(0, 63);
    const away = await deps.sql(`ALTER DATABASE ${quoteIdent(names.live_database)} RENAME TO ${quoteIdent(failed)}`, 'maintenance');
    const back = away.code === 0 ? await deps.sql(`ALTER DATABASE ${quoteIdent(names.aside_database)} RENAME TO ${quoteIdent(names.live_database)}`, 'maintenance') : away;
    if (back.code !== 0) {
      // The count is not the record: the sessions are named, so the next occurrence says whose connections outlived the terminate.
      return { ok: false, detail: `${lastLine(back.stderr) ?? `psql exited ${back.code}`} - ${await attachedSessions(deps, names.live_database)}` };
    }
    await deps.sql(`ALTER DATABASE ${quoteIdent(names.live_database)} WITH ALLOW_CONNECTIONS true`, 'maintenance');
    const endedLine = ended === null ? '' : `, ${ended} session(s) ended first`;
    step(deps, state, 'rolled-back-database', `the restore's copy is kept as ${failed}${endedLine}`);
    return { ok: true, detail: null };
  }
  if (has(state.record, 'live-renamed-aside')) {
    // The swap unfroze the aside copy, so it can hold a session of its own - a monitor, or the API if it found that name while the swap was running.
    // Same move as the branch above, for the same reason (#959).
    await endAttachedSessions(deps, names.aside_database);
    const back = await deps.sql(`ALTER DATABASE ${quoteIdent(names.aside_database)} RENAME TO ${quoteIdent(names.live_database)}`, 'maintenance');
    if (back.code !== 0) {
      // The rename may have happened without its journal line - the mirror image of the case `completeSwap` handles. If the live name is back and the
      // aside name is gone, there is nothing to put back and the clinic is already on its own data.
      const liveExists = await databaseExists(deps, names.live_database);
      const asideExists = await databaseExists(deps, names.aside_database);
      if (!(liveExists && !asideExists)) return { ok: false, detail: `${lastLine(back.stderr) ?? `psql exited ${back.code}`} - ${await attachedSessions(deps, names.aside_database)}` };
    }
    await deps.sql(`ALTER DATABASE ${quoteIdent(names.live_database)} WITH ALLOW_CONNECTIONS true`, 'maintenance');
    step(deps, state, 'rolled-back-database', names.live_database);
    return { ok: true, detail: null };
  }
  // Nothing was renamed: the scratch database and the staging directory are all there is to remove.
  await dropScratch(deps, names).catch(() => undefined);
  fs.rmSync(names.staging_dir, { recursive: true, force: true });
  // The freeze is a statement of its own, so it may have landed without the rename that was meant to follow it.
  const unfrozen = await deps.sql(`ALTER DATABASE ${quoteIdent(names.live_database)} WITH ALLOW_CONNECTIONS true`, 'maintenance');
  return unfrozen.code === 0 ? { ok: true, detail: null } : { ok: false, detail: lastLine(unfrozen.stderr) ?? `psql exited ${unfrozen.code}` };
};

const cleanupAfterSuccess = (deps: RestoreDeps, state: RunState): void => {
  // The staged documents were moved into place; the directory itself may still exist, empty.
  try {
    fs.rmSync(state.record.names.staging_dir, { recursive: true, force: true });
  } catch {
    // Nothing to remove, or a file is still open: not a reason to fail a completed restore.
  }
  deps.log('restore_completed', { restore_id: state.record.restore_id, aside_database: state.record.names.aside_database });
};

/**
 * A failure after the swap: put the clinic back, and say what happened when the putting back fails too. The one outcome this must never produce is
 * `rolled-back` about an installation whose live name is empty.
 */
const failedAfter = async (deps: RestoreDeps, state: RunState, failure: { reason: string; detail: string; nextStep: string }, outcome: 'failed' | 'rolled-back' = 'failed'): Promise<RestoreOutcome> => {
  const back = await rollback(deps, state);
  if (!back.ok) {
    const record = finish(deps, state, 'failed', 'failed', {
      reason_code: 'rollback-incomplete',
      detail: `${failure.detail} The automatic rollback failed too: ${back.detail ?? 'no reason given'}.`,
      next_step: `The clinic is NOT on its own data. The previous database is kept as ${state.record.names.aside_database} and the previous documents as ${state.record.names.aside_uploads_dir}; put them back by hand using docs/operations/clinic-recovery.md.`,
    });
    return { record, recordPath: archiveJournal(deps.config, record) };
  }
  // 079 (#905): the database came back; the documents did not move, because the account cannot rename a directory it did not create. The card renders
  // `next_step` and the outcome label, so this is where a mixed state stops reading as "the clinic was put back as it was".
  const documentsAside = has(state.record, 'rolled-back-documents') ? state.record.names.aside_uploads_dir : null;
  const nextStep =
    documentsAside === null
      ? failure.nextStep
      : `The database is back on the clinic's own data, but the clinic's own documents were NOT moved back: they are in ${documentsAside}, and the Uploads folder holds the backup's documents. Put them back by hand using docs/operations/clinic-recovery.md before the clinic is used.`;
  const record = finish(deps, state, outcome, outcome, { reason_code: failure.reason, detail: failure.detail, next_step: nextStep });
  return { record, recordPath: archiveJournal(deps.config, record) };
};

export interface RestoreOutcome {
  record: RestoreRecord;
  recordPath: string;
}

/**
 * Stop the clinic's processes before anything is read for the checkpoint. A writer that will not stop refuses the restore here, while the
 * clinic is still whole and still running: proceeding would put a rename under a live pool, which is the defect this exists for.
 */
const stopWriters = async (deps: RestoreDeps, state: RunState): Promise<{ ok: true; stopped: boolean } | { ok: false; detail: string }> => {
  if (!deps.writers) return { ok: true, stopped: false };
  let stopped: { ok: true } | { ok: false; detail: string };
  try {
    stopped = await deps.writers.stop();
  } catch (error) {
    // `spawnChild` rejects when the child cannot be started at all, so a stop that rejects is a real path and not a hypothetical one. It is
    // caught here because letting it out would take `runRestore` past the `try` below with the gateway stopped, the API possibly not, and no
    // journal entry and no `finally` - the one way a restore could leave the clinic partly down without a record of it.
    return { ok: false, detail: `the clinic's services could not be stopped: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (!stopped.ok) return { ok: false, detail: stopped.detail };
  step(deps, state, 'writers-stopped', 'the clinic is stopped for the length of the restore');
  return { ok: true, stopped: true };
};

/**
 * Whether the machine can serve again. The journal already says how far the restore got, and that is what decides this: the clinic's processes
 * go back up when the database under them is one the product can use - the restored one after `activated`, the untouched live one when nothing
 * was swapped, or the previous one after a rollback. A restore that swapped the database and then failed, without rolling back, leaves the
 * writers down on purpose: a clinic looking at a broken database is worse than a clinic that is closed and told so.
 */
const servableAfter = (record: RestoreRecord): boolean => {
  // The swap is two renames, not one. `live-renamed-aside` is recorded once the previous database is under its aside name, and until
  // `scratch-renamed-into-place` lands there is no database called `clinic_system` at all - so a journal holding the first and not the second
  // is the one state where the live name is free and the clinic must not be started. `resumePlan` already reads that step as "roll back";
  // the two must not disagree about the same journal.
  const swapped = record.steps.some((entry) => entry.name === 'live-renamed-aside' || entry.name === 'scratch-renamed-into-place');
  if (!swapped) return true;
  return record.phase === 'completed' || record.phase === 'rolled-back';
};

/** Start the clinic again, or say in the record why it stays down. Runs on every path, including a throw. */
/** Start the clinic and answer what happened. Used by the `finally` and by the refusal path, which both need the same honesty. */
const restartWriters = async (deps: RestoreDeps): Promise<{ ok: true } | { ok: false; detail: string }> => {
  if (!deps.writers) return { ok: true };
  try {
    return await deps.writers.start();
  } catch (error) {
    return { ok: false, detail: `the clinic's services could not be started: ${error instanceof Error ? error.message : String(error)}` };
  }
};

const startWriters = async (deps: RestoreDeps, state: RunState): Promise<void> => {
  if (!deps.writers) return;
  if (!servableAfter(state.record)) {
    const notRunning =
      'The clinic is not running: the restore did not reach a state where the database can be served, and starting the clinic would put it in front of that database.';
    // The record may already carry the instruction that gets the clinic back - which database is under which name, and what to do by hand.
    // Replacing it with this sentence would be the record forgetting the one thing the operator needs, so it is added to it instead.
    state.record.next_step =
      state.record.next_step === null || state.record.next_step === ''
        ? `${notRunning} Read the journal, finish or roll back the restore, then start the services by hand.`
        : `${notRunning} ${state.record.next_step}`;
    writeJournal(deps.config, state.record);
    deps.log('restore_writers_left_down', { restore_id: state.record.restore_id, phase: state.record.phase });
    return;
  }
  const started = await restartWriters(deps);
  if (!started.ok) {
    // The restore itself may have succeeded; this says the clinic is not serving, which is the fact a person acts on.
    const prefix = state.record.next_step === null || state.record.next_step === '' ? '' : `${state.record.next_step} `;
    state.record.next_step = `${prefix}The clinic's services did not all start again: ${started.detail}. Start them by hand and check the API before staff use the clinic.`;
    writeJournal(deps.config, state.record);
    deps.log('restore_writers_start_failed', { restore_id: state.record.restore_id, phase: state.record.phase, detail: started.detail });
    return;
  }
  step(deps, state, 'writers-started', 'the clinic is running again');
};

/**
 * Run one restore, start to finish, and file its record.
 *
 * The order is the guarantee: everything that can fail cheaply happens before anything is replaced, and every step after that is one the journal can
 * undo. A failure before the first rename leaves the clinic exactly as it was; a failure after it is rolled back and says so in the record.
 */
export const runRestore = async (deps: RestoreDeps, input: RestoreInput): Promise<RestoreOutcome> => {
  const startedAt = deps.now();
  const pointInTime = pointInTimeOf(input.artifact) ?? new Date(input.point_in_time);
  const state: RunState = {
    record: {
      version: 1,
      restore_id: (deps.newId ?? (() => crypto.randomUUID()))(),
      request_id: input.request_id,
      artifact: input.artifact,
      point_in_time: pointInTime.toISOString(),
      operator: input.operator,
      reason: input.reason,
      requested_by: input.requested_by,
      started_at: startedAt.toISOString(),
      finished_at: null,
      phase: 'staging',
      outcome: null,
      reason_code: null,
      detail: null,
      next_step: null,
      names: { live_database: '', aside_database: '', scratch_database: '', uploads_dir: '', aside_uploads_dir: '', staging_dir: '' },
      steps: [],
      documents_since_backup: null,
      api_ready: null,
      space: null,
      pre_restore_backup: null,
    },
  };

  const ready = preflight(deps, input.artifact);
  if (!ready.ok) {
    // The journal is written even for a refusal: a restore that never started is still something the clinic may need to explain.
    state.record.names = {
      live_database: '', aside_database: '', scratch_database: '',
      uploads_dir: deps.config.uploadsDir, aside_uploads_dir: '', staging_dir: '',
    };
    const record = finish(deps, state, 'failed', 'failed', { reason_code: ready.reason, detail: ready.detail, next_step: ready.nextStep });
    return { record, recordPath: archiveJournal(deps.config, record) };
  }
  state.record.names = ready.names;

  // #1034: the fence is the swap's, not the restore's, so this is assigned inside the `try` where the swap begins.
  let writers: { ok: true; stopped: boolean } | { ok: false; detail: string } = { ok: true, stopped: false };
  try {

  // The disk is asked before the person is asked to wait: a copy that cannot fit is refused here, while the clinic is still whole.
  const room = await checkSpace(deps, ready.files, ready.names);
  state.record.space = room.space;
  if (!room.ok) {
    writeJournal(deps.config, state.record);
    const record = finish(deps, state, 'failed', 'failed', { reason_code: room.reason, detail: room.detail, next_step: room.nextStep });
    return { record, recordPath: archiveJournal(deps.config, record) };
  }

  const staged = await stage(deps, state, ready.files);
  // `return await`, not `return`: a returned promise hands control to the `finally` at the point of the `return`, so the clinic would be started
  // while the rollback was still putting the database back and before the record said what happened. The failure has to be finished first.
  if (!staged.ok) return await failedAfter(deps, state, staged);

  // The data as it is now, in an archive, before anything is replaced. Recorded either way; never a reason to stop.
  await takePreRestoreBackup(deps, state);

  // Counted before the documents move: after the swap the live directory is the backup's, and the answer would be zero.
  state.record.documents_since_backup = countDocumentsSince(ready.names.uploads_dir, pointInTime);
  writeJournal(deps.config, state.record);

  // #1034: **the fence covers the swap, and nothing before it.** The restore contract (`docs/operations/clinic-recovery.md`) has the clinic working
  // while the archive is staged, verified and backed up - and `pg_dump` is a consistent snapshot on its own, so consistency is not what this is for.
  // It is for the pool the API holds across the rename: after the live database is renamed away, every connection in that pool answers "does not
  // exist". Stopping the writers is the only way to remove that window today, and it is deliberately narrow: the clinic is down for the swap, not for
  // the restore.
  writers = await stopWriters(deps, state);
  if (!writers.ok) {
    writeJournal(deps.config, state.record);
    // Nothing has been replaced: the scratch database and the staged documents are this restore's own work and are removed, so the clinic is left
    // exactly as it was found. The stop may have got partway through, so what it took down is brought back up and the record says whether that worked.
    try {
      await dropScratch(deps, ready.names);
    } catch (error) {
      // Not swallowed: a scratch database left behind is disk the clinic needs, and the record is where the next person looks for it.
      deps.log('restore_scratch_not_dropped', { restore_id: state.record.restore_id, detail: error instanceof Error ? error.message : String(error) });
    }
    try {
      fs.rmSync(ready.names.staging_dir, { recursive: true, force: true });
    } catch (error) {
      deps.log('restore_staging_not_removed', { restore_id: state.record.restore_id, detail: error instanceof Error ? error.message : String(error) });
    }
    const back = await restartWriters(deps);
    const record = finish(deps, state, 'failed', 'failed', {
      reason_code: 'writers-running',
      detail: writers.detail,
      next_step: back.ok
        ? 'The clinic was not changed and is running again. Stop the service that would not stop, then run the restore again.'
        : `The clinic was not changed, but its services are not all running: ${back.detail}. Start them by hand (docs/operations/clinic-recovery.md) before staff use the clinic.`,
    });
    return { record, recordPath: archiveJournal(deps.config, record) };
  }

  const swapped = await swapDatabase(deps, state);
  if (!swapped.ok) return await failedAfter(deps, state, swapped);

  const documents = await swapDocuments(deps, state);
  if (!documents.ok) return await failedAfter(deps, state, documents);

  // Before anything is activated: the data is in place, and the schema has to be this installation's before the program serves it.
  const migrated = await migrate(deps, state);
  if (!migrated.ok) return await failedAfter(deps, state, migrated, 'rolled-back');

  const verified = await verify(deps, state);
  if (!verified.ok) return await failedAfter(deps, state, verified, 'rolled-back');

  const activated = await activate(deps, state);
  if (!activated.ok) {
    // The data is restored and verified; only the activation failed. Rolling back would throw away a good restore, so the record says what is left to do.
    const record = finish(deps, state, 'failed', 'failed', { reason_code: activated.reason, detail: activated.detail, next_step: activated.nextStep });
    return { record, recordPath: archiveJournal(deps.config, record) };
  }

  // What the operator reads on a restore that completed. A restore that moved the data forward says so with both versions - it is the fact support will
  // ask for later - and a restore whose schema could not be compared says that too, so "restored" is never read as "verified against this version".
  const migratedStep = state.record.steps.find((entry) => entry.name === 'schema-migrated');
  const uncheckedStep = state.record.steps.find((entry) => entry.name === 'schema-unchecked');
  const moved: { detail?: string | null } = migratedStep
    ? {
        detail: `${backupSide(state.record.backup_version)} and ${installedSide(state.record.installed_version)}; the restored database was brought up to ${state.record.installed_version === null ? 'this installation' : `version ${state.record.installed_version}`} (${migratedStep.detail ?? ''})`,
      }
    : uncheckedStep
      ? { detail: `the restored data was verified against the backup's own manifest, but its schema was not compared with this installation: ${uncheckedStep.detail ?? 'no reason was recorded'}` }
      : {};
  cleanupAfterSuccess(deps, state);
  const record = finish(deps, state, 'completed', 'completed', moved);
  return { record, recordPath: archiveJournal(deps.config, record) };
  } finally {
    if (writers.ok && writers.stopped) {
      await startWriters(deps, state);
      // What the finally records happens after the record was archived, and `step()` writes the working journal to do it - so a restore that
      // is over would leave a journal behind for the next process to resolve. The archive is written again here (the same file for the same
      // restore id) so the record on disk carries the last steps and the working copy is gone.
      archiveJournal(deps.config, state.record);
    }
  }
};

/**
 * Resolve a journal a previous process left behind. Called before the service does anything else, because a machine that died mid-swap has a live
 * database name that is either free or holding the restored copy, and only the journal says which.
 */
export const resolveInterrupted = async (deps: RestoreDeps): Promise<RestoreOutcome | null> => {
  const { record, error } = readJournal(deps.config);
  if (error) {
    deps.log('restore_journal_unreadable', { error });
    return null;
  }
  if (!record) return null;
  const plan = resumePlan(record);
  const state: RunState = { record };
  deps.log('restore_resumed', { restore_id: record.restore_id, phase: record.phase, plan });

  if (plan === 'clean-up') {
    if (!isTerminal(record.phase)) {
      // Nothing in the journal says a rename happened - but the journal is the thing that lags, not the server. Two statements in the swap are not
      // followed by a journal line atomically: the freeze, and the rename of the live database aside. So the server is asked what is actually there.
      let putBack = false;
      let liveExists = true;
      let asideExists = false;
      const names = record.names;
      if (names.live_database !== '' && names.aside_database !== '') {
        liveExists = await databaseExists(deps, names.live_database);
        asideExists = await databaseExists(deps, names.aside_database);
        if (!liveExists && asideExists) {
          const back = await deps.sql(`ALTER DATABASE ${quoteIdent(names.aside_database)} RENAME TO ${quoteIdent(names.live_database)}`, 'maintenance');
          putBack = back.code === 0;
          liveExists = putBack;
          deps.log('restore_cleanup_put_back', { restore_id: record.restore_id, put_back: putBack, detail: putBack ? null : lastLine(back.stderr) });
        }
      }
      // Remove what this restore made. The scratch is a staged copy and never the clinic's data; the staging directory is decrypted documents that
      // were never put in place.
      await dropScratch(deps, names).catch(() => undefined);
      fs.rmSync(names.staging_dir, { recursive: true, force: true });
      // A process that died between freezing the live database and renaming it leaves the clinic's own database refusing connections.
      // `ALLOW_CONNECTIONS true` on a database that was never frozen changes nothing, so it is always undone here.
      let unfrozen = true;
      if (names.live_database !== '') {
        const allow = await deps.sql(`ALTER DATABASE ${quoteIdent(names.live_database)} WITH ALLOW_CONNECTIONS true`, 'maintenance');
        unfrozen = allow.code === 0;
      }
      // The clinic is only in trouble when its data is somewhere else: the previous database exists under its aside name and the live name does not.
      if (!unfrozen || (asideExists && !liveExists)) {
        // The clinic is not where this branch can leave it: its own database is under another name and this process could not put it back.
        const failed = finish(deps, state, 'failed', 'failed', {
          reason_code: 'interrupted-incomplete',
          detail: `the service stopped during the swap and the previous database could not be put back automatically${putBack ? '' : ` (it is kept as ${names.aside_database})`}`,
          next_step: `The clinic is NOT on its own data. Put it back by hand using docs/operations/clinic-recovery.md: rename ${names.aside_database} to ${names.live_database}.`,
        });
        return { record: failed, recordPath: archiveJournal(deps.config, failed) };
      }
      const finished = finish(deps, state, 'failed', 'failed', {
        reason_code: putBack ? 'interrupted-put-back' : 'interrupted',
        detail: putBack ? 'the service stopped during the rename; the previous database was put back' : 'the service stopped before anything was replaced',
        next_step: 'The clinic is unchanged. Start the restore again when the machine is ready.',
      });
      return { record: finished, recordPath: archiveJournal(deps.config, finished) };
    }
    return { record, recordPath: archiveJournal(deps.config, record) };
  }

  if (plan === 'roll-back') {
    const back = await rollback(deps, state);
    if (!back.ok) {
      const failed = finish(deps, state, 'failed', 'failed', {
        reason_code: 'rollback-incomplete',
        detail: `the service stopped during the swap and the previous database could not be put back automatically: ${back.detail ?? 'no reason given'}`,
        next_step: `The clinic is NOT on its own data. The previous database is kept as ${record.names.aside_database}; put it back by hand using docs/operations/clinic-recovery.md.`,
      });
      return { record: failed, recordPath: archiveJournal(deps.config, failed) };
    }
    const finished = finish(deps, state, 'rolled-back', 'rolled-back', {
      reason_code: 'interrupted',
      detail: 'the service stopped during the swap and the previous database was put back',
      next_step: 'The clinic is on the data it had before the restore. Start it again when the machine is ready.',
    });
    return { record: finished, recordPath: archiveJournal(deps.config, finished) };
  }

  // Roll forward: the archive is verified and only renames remain, so the restore is completed rather than abandoned.
  const completed = await completeSwap(deps, state);
  if (!completed.ok) return failedAfter(deps, state, completed, 'rolled-back');
  const documents = has(record, 'documents-swapped') ? ({ ok: true } as const) : await swapDocuments(deps, state);
  if (!documents.ok) return failedAfter(deps, state, documents, 'rolled-back');
  const verified = await verify(deps, state);
  if (!verified.ok) return await failedAfter(deps, state, verified, 'rolled-back');
  const activated = await activate(deps, state);
  if (!activated.ok) {
    const finished = finish(deps, state, 'failed', 'failed', { reason_code: activated.reason, detail: activated.detail, next_step: activated.nextStep });
    return { record: finished, recordPath: archiveJournal(deps.config, finished) };
  }
  cleanupAfterSuccess(deps, state);
  const finished = finish(deps, state, 'completed', 'completed', {});
  return { record: finished, recordPath: archiveJournal(deps.config, finished) };
};

/** The published view of the last restore, for the product's status document. */
export interface RestoreView {
  restore_id: string;
  artifact: string;
  point_in_time: string;
  operator: string;
  reason: string;
  started_at: string;
  finished_at: string | null;
  phase: RestorePhase;
  outcome: RestoreRecord['outcome'];
  reason_code: string | null;
  detail: string | null;
  next_step: string | null;
  aside_database: string;
  aside_uploads_dir: string;
  /**
   * Where the clinic's own documents are, when a rollback left them aside instead of moving them back (#905). Null when they are where they belong.
   * The card needs it to say that the database and the documents are in different states - a screen that cannot say that has moved the truth from the
   * wrong place to nowhere.
   */
  documents_left_aside: string | null;
  documents_since_backup: number | null;
  api_ready: boolean | null;
  space: RestoreSpace | null;
  pre_restore_backup: PreRestoreBackup | null;
  /** The version the backup came from, and the version this installation is at. Both null when nothing has read them yet. */
  backup_version: string | null;
  installed_version: string | null;
  in_progress: boolean;
}

export const viewOf = (record: RestoreRecord): RestoreView => ({
  restore_id: record.restore_id,
  artifact: record.artifact,
  point_in_time: record.point_in_time,
  operator: record.operator,
  reason: record.reason,
  started_at: record.started_at,
  finished_at: record.finished_at,
  phase: record.phase,
  outcome: record.outcome,
  reason_code: record.reason_code,
  detail: record.detail,
  next_step: record.next_step,
  aside_database: record.names.aside_database,
  aside_uploads_dir: record.names.aside_uploads_dir,
  documents_left_aside: has(record, 'rolled-back-documents') ? record.names.aside_uploads_dir : null,
  documents_since_backup: record.documents_since_backup,
  api_ready: record.api_ready,
  space: record.space,
  pre_restore_backup: record.pre_restore_backup,
  backup_version: record.backup_version ?? null,
  installed_version: record.installed_version ?? null,
  in_progress: !isTerminal(record.phase),
});

/** Whether a restore is in flight, so a backup run can stand aside for it rather than dump a database that is being swapped. */
export const restoreInProgress = (config: RecoveryConfig): boolean => {
  const { record } = readJournal(config);
  return record !== null && !isTerminal(record.phase);
};

/** The scope a record's artifact covered, when the sidecar beside it says: used by the published index, never guessed. */
export const scopeOfIndex = (value: unknown): AttemptScope => (value === 'database_only' || value === 'database_and_documents' ? value : 'unknown');
