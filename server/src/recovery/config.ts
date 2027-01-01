/**
 * 079 (WP-06): what `clinic-recovery` reads, and what it hands the shell.
 *
 * The service has no configuration file of its own. Everything it needs is already in the installation's `.env` (the one the API reads) plus the tree
 * the plan names, and a second settings file would be a second place to be wrong about which disk the backups go to.
 *
 * Two conversions are the whole substance of this file, and both are the kind that fail silently on a clinic's machine:
 *
 *   - every connection string in the `.env` reaches the shell, found rather than listed. #302 added `DATABASE_QUEUE_URL` to the example, and a
 *     hand-written list of four leaves the fifth pointing at a service that does not exist on this machine;
 *   - the paths the shell receives are the Git Bash form of the Windows ones. `backup.sh` compares device numbers with `stat` and hands its target to
 *     `rclone`, and `D:/clinic-backup` is a path neither of them understands the way the operator meant it.
 */

import fs from 'fs';
import path from 'path';

import { readInstalledVersion } from '../cli/update/machine';

export interface RecoveryConfig {
  /** The directory holding `deploy/` and `server/`: the versioned install on a clinic machine, the checkout in CI. */
  bundleRoot: string;
  installRoot: string;
  dataRoot: string;
  envFile: string;
  uploadsDir: string;
  secretsDir: string;
  logsDir: string;
  recoveryDir: string;
  rehearsalDir: string;
  statePath: string;
  heartbeatPath: string;
  logPath: string;
  backupScript: string;
  checkKeyScript: string;
  restoreScript: string;
  restoreDocumentsScript: string;
  rehearsalRecordScript: string;
  targetGuardScript: string;
  manifestJs: string;
  /** Where `dist/cli/*.js` lives: `restore.sh` runs `db-roles`, `rls-check` and `verify-restore` from it. */
  appDir: string;
  bashExe: string;
  nodeExe: string;
  pgBinDir: string;
  hostBinDir: string;
  /** The clinic's backup disk, as the operator wrote it and as the shell needs it. Both null on a demo installation. */
  targetWindowsPath: string | null;
  targetBashPath: string | null;
  /** The age private key on the clinic's own media. Null when the installation names none. */
  keyFile: string | null;
  rehearsalEveryDays: number;
  backupTimeoutMs: number;
  rehearsalTimeoutMs: number;
  /**
   * T092: the restore's own bound. Longer than a backup's, because it restores into a second database and then verifies it, and because a restore is
   * the operation a clinic waits on rather than one that must not outlive an hour's slot.
   */
  restoreTimeoutMs: number;
  keyCheckTimeoutMs: number;
  installationId: string | null;
  /** The `.env`, verbatim: what the shell inherits. */
  env: Record<string, string>;
}

export interface ResolveInput {
  env: Record<string, string>;
  bundleRoot: string;
  installRoot: string;
  dataRoot: string;
  bashExe: string;
  nodeExe: string;
  pgBinDir: string;
  hostBinDir: string;
}

/** One `KEY=value` per line. Quotes are stripped, a `#` inside a value is part of it, and a CRLF file reads the same as an LF one. */
export const parseEnvFile = (text: string): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const split = trimmed.indexOf('=');
    if (split < 1) continue;
    const key = trimmed.slice(0, split).trim();
    let value = trimmed.slice(split + 1).trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return env;
};

/**
 * `D:\clinic-backup` and `D:/clinic-backup` both mean `/d/clinic-backup` to Git Bash, and a path that is already POSIX is left alone so the same value
 * can be used on both hosts. A relative path is refused: the service has no working directory an operator could mean by it.
 */
export const toBashPath = (value: string): string => {
  const forward = value.replace(/\\/g, '/');
  const drive = /^([A-Za-z]):(.*)$/.exec(forward);
  if (drive) {
    const rest = drive[2].replace(/^\/+/, '');
    return `/${drive[1].toLowerCase()}${rest === '' ? '' : `/${rest}`}`;
  }
  if (forward.startsWith('/')) return forward;
  throw new Error(`a path the shell is given must be absolute: ${value}`);
};

const positiveInteger = (value: string | undefined, name: string, fallback: number): number => {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value.trim());
  if (!Number.isInteger(parsed) || parsed < 1) throw new Error(`${name} must be a whole number of at least 1, not "${value}"`);
  return parsed;
};

/**
 * A child's deadline, in minutes, from the `.env`.
 *
 * Every one of them is settable because a bound is only right relative to what waits on it. Forty-five minutes is a fair deadline for a backup on a
 * clinic's disk; inside a seventy-five-minute CI job that also has to prove a restore, it is a deadline that outlives the job, so the job is what fails
 * and the child never gets to say what went wrong. The proof in `deploy/windows/recovery/` sets both of the long ones small for that reason.
 */
const minutes = (value: string | undefined, name: string, fallbackMinutes: number): number => positiveInteger(value, name, fallbackMinutes) * 60 * 1000;

/**
 * Where `dist/cli/*.js` lives, which `restore.sh` runs (`db-roles`, `rls-check`, `verify-restore`).
 *
 * A checkout keeps it in `server/`. An installation keeps the program in `Host\app` and the `deploy/` scripts beside it (`Host\app\deploy`), so
 * `<bundleRoot>\server` does not exist there and a restore would look for its own tools in a directory the installer never made. Which layout this
 * is, is decided by what is on the disk rather than by a second argument the service could be started with and get wrong: a checkout always wins,
 * because `server/dist` is there.
 */
export const resolveAppDir = (bundleRoot: string): string => {
  if (fs.existsSync(path.join(bundleRoot, 'server', 'dist'))) return path.join(bundleRoot, 'server');
  if (fs.existsSync(path.join(bundleRoot, 'dist'))) return bundleRoot;
  return path.join(bundleRoot, 'server');
};

export const resolveConfig = (input: ResolveInput): RecoveryConfig => {
  const env = input.env;
  const value = (key: string): string => (env[key] ?? '').trim();

  const backupScript = path.join(input.bundleRoot, 'deploy', 'backup', 'backup.sh');
  const target = value('BACKUP_TARGET_DIR');
  const keyFile = value('RECOVERY_KEY_FILE');

  return {
    bundleRoot: input.bundleRoot,
    installRoot: input.installRoot,
    dataRoot: input.dataRoot,
    envFile: path.join(input.dataRoot, 'Configuration', '.env'),
    uploadsDir: path.join(input.dataRoot, 'Uploads'),
    secretsDir: path.join(input.dataRoot, 'Secrets'),
    logsDir: path.join(input.dataRoot, 'Logs'),
    recoveryDir: path.join(input.dataRoot, 'Recovery'),
    rehearsalDir: path.join(input.dataRoot, 'Recovery', 'rehearsals'),
    statePath: path.join(input.dataRoot, 'Recovery', 'state.json'),
    // The file the API's readiness reads. Named in the `.env` by the installer; when it is not, the native default: under `Recovery` and not `Logs`,
    // because a service that can rewrite the record of when it last backed up in a directory it owns anyway is a service that can hide its own failure -
    // and in `Recovery\published`, because that is the directory the API is granted read on (#956). A path at the root of `Recovery` is one the API
    // cannot open at all, and every installation would report its backup status as unreadable.
    heartbeatPath: value('BACKUP_HEARTBEAT_FILE') || path.join(input.dataRoot, 'Recovery', 'published', 'backup-heartbeat'),
    logPath: path.join(input.dataRoot, 'Logs', 'clinic-recovery.log'),
    backupScript,
    checkKeyScript: path.join(input.bundleRoot, 'deploy', 'backup', 'check-key.sh'),
    restoreScript: path.join(input.bundleRoot, 'deploy', 'backup', 'restore.sh'),
    restoreDocumentsScript: path.join(input.bundleRoot, 'deploy', 'backup', 'restore-documents.sh'),
    rehearsalRecordScript: path.join(input.bundleRoot, 'deploy', 'backup', 'rehearsal-record.sh'),
    targetGuardScript: path.join(input.bundleRoot, 'deploy', 'backup', 'target-guard.sh'),
    manifestJs: path.join(input.bundleRoot, 'deploy', 'backup', 'manifest.mjs'),
    appDir: resolveAppDir(input.bundleRoot),
    bashExe: input.bashExe,
    nodeExe: input.nodeExe,
    pgBinDir: input.pgBinDir,
    hostBinDir: input.hostBinDir,
    targetWindowsPath: target === '' ? null : target,
    targetBashPath: target === '' ? null : toBashPath(target),
    keyFile: keyFile === '' ? null : keyFile,
    rehearsalEveryDays: positiveInteger(value('RECOVERY_REHEARSAL_DAYS'), 'RECOVERY_REHEARSAL_DAYS', 30),
    // A run that outlives this is not a slow backup, it is a stuck one, and the next hour's slot must not be spent waiting for it.
    backupTimeoutMs: minutes(value('RECOVERY_BACKUP_TIMEOUT_MINUTES'), 'RECOVERY_BACKUP_TIMEOUT_MINUTES', 45),
    // Never longer than the backup's own bound: a restore of a dump cannot legitimately take longer than producing it, and the rehearsal is the step
    // the go-live checklist waits on - a four-hour deadline there is a checklist that hangs rather than a rehearsal that reports. It was four hours.
    rehearsalTimeoutMs: minutes(value('RECOVERY_REHEARSAL_TIMEOUT_MINUTES'), 'RECOVERY_REHEARSAL_TIMEOUT_MINUTES', 45),
    // T092: a restore restores a second copy and verifies it, so it is bounded at twice the rehearsal's default. It is still bounded: a restore that
    // never returns leaves a clinic unable to say whether it is running on its data or on a scratch copy.
    restoreTimeoutMs: minutes(value('RECOVERY_RESTORE_TIMEOUT_MINUTES'), 'RECOVERY_RESTORE_TIMEOUT_MINUTES', 90),
    keyCheckTimeoutMs: minutes(value('RECOVERY_KEY_CHECK_TIMEOUT_MINUTES'), 'RECOVERY_KEY_CHECK_TIMEOUT_MINUTES', 5),
    installationId: value('INSTALLATION_ID') || null,
    env,
  };
};

export const hasSameDeviceConsent = (config: RecoveryConfig, target = config.targetWindowsPath): boolean => {
  const approved = config.env.BACKUP_TARGET_SAME_DEVICE_PATH?.trim();
  return target !== null && target === approved && config.env.BACKUP_TARGET_SAME_DEVICE?.trim() === '1';
};

/**
 * The backup tools this installation must have, by the directory the installer put them in - and the ones that are not there.
 *
 * The directory used to be a guess: `C:\Program Files\Kelancare`, whatever the clinic chose. On an installation anywhere else that is a directory that
 * does not exist, and the shell that runs `backup.sh` got a PATH with no `age.exe` and no `rclone.exe` on it - so the first backup spent two minutes
 * of `pg_dump` and then failed with `age: command not found`, which names neither the tool's directory nor the setting that was wrong. The roots come
 * from the installer now, and this is what says they arrived: the service refuses to start rather than starting, looking healthy and failing at the
 * first backup.
 */
export const BACKUP_TOOLS = ['age.exe', 'rclone.exe'];

export const missingBackupTools = (config: RecoveryConfig): string[] =>
  BACKUP_TOOLS.map((name) => path.join(config.hostBinDir, name)).filter((file) => !fs.existsSync(file));

/**
 * The environment one child gets: the installation's `.env`, with the values that were facts about a container replaced by facts about this machine.
 *
 * The PATH comes first so the scripts call the binaries that shipped with the installation rather than whatever a machine's PATH happens to hold -
 * a clinic's machine with an old `pg_dump` on it would otherwise produce a dump its own PostgreSQL cannot read.
 */
/**
 * The version this installation is at, from the record the setup writes - the one source the update gate reads (`cli/update/machine.ts`). Null when the
 * record is not there or does not carry a version this product can read; a backup then records that it came from an installation that named no version,
 * which is the honest answer and not a guess at one.
 */
const installedVersionOf = (config: RecoveryConfig): string | null => {
  const read = readInstalledVersion({ configurationDir: path.join(config.dataRoot, 'Configuration'), installationDir: config.appDir });
  return read.ok ? read.version : null;
};

/**
 * The strings that are not versions, whoever put them there.
 *
 * `deploy/env.local.example` used to ship `APP_VERSION=local` under its images section - a label for the images a machine builds itself, which is not a statement
 * about what this installation is at - and `config/env.ts` falls back to `dev` when a build stamped nothing. Both end up in `application.version` in a
 * backup's manifest, and a backup that says `local` cannot be compared with anything: the restore that reads it printed "the backup was taken by version
 * local" on a machine that knew perfectly well it was at `0.1.1`.
 */
export const VERSION_PLACEHOLDERS = ['local', 'dev'];

/** A value that names a build, or nothing. Shared with `restore.ts`, which reads the version back out of a manifest. */
export const realVersion = (value: string | null | undefined): string | null => {
  const trimmed = (value ?? '').trim();
  if (trimmed === '' || VERSION_PLACEHOLDERS.includes(trimmed.toLowerCase())) return null;
  return trimmed;
};

export const buildChildEnv = (config: RecoveryConfig, base: NodeJS.ProcessEnv): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) if (typeof value === 'string') env[key] = value;
  Object.assign(env, config.env);

  const sameDeviceConsent = hasSameDeviceConsent(config);
  const derived: Record<string, string> = {
    // `/backups` is the bind mount inside compose. On this machine the target is the disk itself.
    BACKUP_REMOTE: config.targetBashPath ?? '',
    BACKUP_TARGET_SAME_DEVICE: sameDeviceConsent ? '1' : '0',
    BACKUP_TARGET_SAME_DEVICE_PATH: sameDeviceConsent ? (config.targetBashPath ?? '') : '',
    // `backup.sh` reads its documents from the API's mount by default; natively the uploads directory is a real one.
    CLINIC_UPLOAD_DIR: toBashPath(config.uploadsDir),
    // `node /manifest.mjs` and `sh /target-guard.sh` are paths inside the backup image.
    MANIFEST_JS: config.manifestJs,
    TARGET_GUARD: toBashPath(config.targetGuardScript),
    APP_DIR: config.appDir,
    // The heartbeat is written by the service after the attempt (see `heartbeat.ts`); the script's own write is superseded a moment later, and
    // pointing it at the same file keeps the two agreeing rather than fighting over two files.
    BACKUP_HEARTBEAT_FILE: config.heartbeatPath,
    STORAGE_DRIVER: config.env.STORAGE_DRIVER || 'local',
    // T139: the version that took a backup, in the manifest's own `application.version` field - empty on every native installation until now, because
    // nothing set `APP_VERSION` and the setup writes it nowhere, so a restore could not tell an older backup from a newer one. Read from the record the
    // setup writes rather than from a `package.json`, for the reason the update gate has: the server's says `1.0.0` on an installation of `0.1.0`.
    //
    // #1187 follow-up: the record comes first, and the `.env` is the fallback rather than the other way round. Every native installation's `.env` is
    // written from `deploy/env.local.example`, which carried `APP_VERSION=local`, so "the environment already carries it" meant every backup taken on a
    // real machine recorded the literal string `local` while `installation.json` beside it said `0.1.1` - a Windows run on 2027-01-01 has both facts in
    // one log. A placeholder is not a version in either place, so it is skipped; what is left is the record, or a real value the caller set, or nothing
    // - and a manifest with no version says so in as many words (`restore.sh` prints "an installation that recorded no version") instead of naming one
    // that is not true.
    APP_VERSION: installedVersionOf(config) ?? realVersion(config.env.APP_VERSION) ?? '',
    // The database client, by the path this installation keeps it at. `backup.sh` reads these before it falls back to `PATH`, and on Windows `PATH` is not
    // enough: the bundled `psql` sits in `Host\pgsql\bin`, a directory the recovery account has to be granted, and `command -v psql` answered "not on
    // PATH" for a file that was on PATH and unreachable - which reads as a transient failure and leaves a clinic with no backups.
    ...(process.platform === 'win32'
      ? {
          CLINIC_PSQL: path.join(config.pgBinDir, 'psql.exe'),
          CLINIC_PG_DUMP: path.join(config.pgBinDir, 'pg_dump.exe'),
          CLINIC_PG_RESTORE: path.join(config.pgBinDir, 'pg_restore.exe'),
        }
      : {}),
  };
  Object.assign(env, derived);

  // Windows separates PATH entries with `;`, and this runs only on Windows. The node directory is added because `backup.sh` calls `node` for the
  // libpq URL, the manifest and `verify-restore`, and a service's PATH does not carry the installer's.
  //
  // Git's own directories are added for the same reason, one layer down: `backup.sh` runs `pg_dump` from inside psql with `\!`, and psql executes that
  // through the C runtime's `system()`, which on Windows is `cmd.exe` - a shell with no `bash`, no `cygpath` and no `touch`. The line names `bash`, and
  // the child needs to be able to find it. `usr\bin` is where Git keeps those tools; `bin` is where it keeps `bash.exe`.
  const gitBin = path.dirname(config.bashExe);
  const entries = [config.hostBinDir, config.pgBinDir, path.dirname(config.nodeExe), gitBin, path.join(gitBin, '..', 'usr', 'bin'), base.PATH ?? ''].filter(
    (entry) => entry !== '',
  );
  env.PATH = entries.join(';');
  return env;
};
