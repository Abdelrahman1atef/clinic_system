#!/usr/bin/env node
/**
 * 079 (WP-06): `clinic-recovery`, the fourth Windows service of the native installation.
 *
 * In the Docker installation the backup is a `backup` container driven by crond. Natively it is this: a process with its own schedule, its own log, and
 * a failure that is visible instead of silent. The work itself is still `deploy/backup/*.sh` - this program decides when to run it, what it said, and
 * what a clinic should be told.
 *
 *   clinic-recovery run                the service: schedule, run, record, repeat (WinSW runs this)
 *   clinic-recovery once [--daily]     one backup now, whatever the schedule says
 *   clinic-recovery status [--json]    is this installation healthy, and why
 *   clinic-recovery check-key          prove the key media opens the newest backup, and record the date
 *   clinic-recovery rehearse           restore the newest backup into a scratch database and verify it
 *
 * Every command reads the installation's `.env` (`C:\ProgramData\Kelancare\Configuration\.env` unless `--env-file` names another), and none of them
 * needs the database to answer.
 *
 * Exit codes: `status` is 0 only for a machine that is ok and whose key has not been proven wrong; `once`, `check-key` and `rehearse` are 0 when the
 * thing they did worked. The installer and the Windows CI job fail on these codes, so they are part of the contract rather than a convenience.
 */

import fs from 'fs';
import path from 'path';

import { buildChildEnv, missingBackupTools, parseEnvFile, resolveConfig, type RecoveryConfig } from '../recovery/config';
import { spawnChild } from '../recovery/exec';
import { absentKeyCheck, runKeyCheck } from '../recovery/key-check';
import { createLogger } from '../recovery/log';
import { runRehearsal } from '../recovery/rehearsal';
import { createRecoveryService, defaultFileExists, retentionSettingsFrom, runServiceLoop } from '../recovery/service';
import { readProcessAccount } from '../recovery/identity';
import { resolveSettings, settingsPath } from '../recovery/settings';
import { buildStatus, exitCodeFor, formatStatus } from '../recovery/status';
import { emptyState, readState, writeState, type RecoveryState } from '../recovery/state';
import { writeHeartbeat } from '../recovery/heartbeat';

interface Options {
  command: string;
  envFile?: string;
  dataRoot?: string;
  installRoot?: string;
  bundleRoot?: string;
  json: boolean;
  daily: boolean;
  key?: string;
}

const parseArgs = (argv: string[]): Options => {
  const options: Options = { command: argv[0] ?? 'status', json: false, daily: false };
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = (): string => {
      const value = argv[index + 1];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      index += 1;
      return value;
    };
    if (arg === '--json') options.json = true;
    else if (arg === '--daily') options.daily = true;
    else if (arg === '--env-file') options.envFile = next();
    else if (arg === '--data-root') options.dataRoot = next();
    else if (arg === '--install-root') options.installRoot = next();
    else if (arg === '--bundle-root') options.bundleRoot = next();
    else if (arg === '--key') options.key = next();
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
};

/** Git Bash is a dependency of the native installation (the installer needs it for `start.sh`), and the scripts are shell. */
const findBash = (): string => {
  const candidates = [
    process.env.RECOVERY_BASH ?? '',
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe'),
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'usr', 'bin', 'bash.exe'),
  ].filter((candidate) => candidate !== '');
  for (const candidate of candidates) if (fs.existsSync(candidate)) return candidate;
  return 'bash';
};

/**
 * The installation's bundle root: the folder that holds `deploy/`, where the backup and restore scripts live.
 *
 * It is found from the program's own location rather than assumed, because the two layouts put this file at different depths: a checkout runs
 * `server/src/cli/clinic-recovery.js` (three levels below the root), an installation runs `Host\\app\\dist\\cli\\clinic-recovery.js` (two). A
 * single relative default is therefore right for one of them and wrong for the other - and the wrong one was the installation, which is the
 * only place it matters. It went unnoticed until an update ran on a real machine because every other caller states the root: the service
 * definition (`install-recovery-service.ps1:385`) and the proof (`prove-recovery.ps1:210`) both pass `--bundle-root`. A default nothing
 * exercises is not a default, it is a guess with a comment.
 *
 * The marker is the backup script every recovery command runs, and a search that finds nothing refuses by name instead of resolving to a folder
 * that looks plausible.
 */
export const findBundleRoot = (from: string = __dirname): string => {
  const looked: string[] = [];
  let dir = from;
  for (let depth = 0; depth < 5; depth += 1) {
    looked.push(dir);
    if (fs.existsSync(path.join(dir, 'deploy', 'backup', 'backup.sh'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  throw new Error(`the installation's scripts are not beside this program: looked for deploy${path.sep}backup${path.sep}backup.sh in ${looked.join(', ')} - pass --bundle-root with the folder that holds deploy`);
};

const loadConfig = (options: Options): RecoveryConfig => {
  const dataRoot = options.dataRoot ?? path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'Kelancare');
  const installRoot = options.installRoot ?? 'C:\\Program Files\\Kelancare';
  const bundleRoot = options.bundleRoot ?? findBundleRoot();
  const envFile = options.envFile ?? path.join(dataRoot, 'Configuration', '.env');
  let text = '';
  try {
    text = fs.readFileSync(envFile, 'utf8');
  } catch {
    throw new Error(`the installation's .env is not readable at ${envFile}: this is not an installation, or it was not set up by the installer`);
  }
  return resolveConfig({
    env: parseEnvFile(text),
    bundleRoot,
    installRoot,
    dataRoot,
    bashExe: findBash(),
    nodeExe: process.execPath,
    // The database engine lives with the clinic's data: PostgreSQL reads its own path in the system code page, so it cannot live in a folder whose path has
    // Arabic in it, and the folder the clinic chooses may. The install root is still checked, because an installation made before that change has it there -
    // and an installation that names the directory itself wins over both.
    pgBinDir: process.env.RECOVERY_PG_BIN ?? firstExisting([path.join(dataRoot, 'Host', 'pgsql', 'bin'), path.join(installRoot, 'Host', 'pgsql', 'bin')], path.join(dataRoot, 'Host', 'pgsql', 'bin')),
    hostBinDir: path.join(installRoot, 'Host', 'bin'),
  });
};

/** The first directory of the list that exists, or the fallback when none does - a directory that is not there is not an answer. */
const firstExisting = (candidates: string[], fallback: string): string => candidates.find((candidate) => fs.existsSync(candidate)) ?? fallback;

const loadState = (config: RecoveryConfig): RecoveryState => readState(config.statePath).state ?? emptyState();

const main = async (): Promise<number> => {
  const options = parseArgs(process.argv.slice(2));
  const baseConfig = loadConfig(options);
  // The destination comes from the settings document once it exists, and from `.env` only to seed it. Resolved here as well as in the loop, so every
  // command - `once`, `status`, `check-key`, `rehearse` - acts on the same destination the service would, rather than on the value in `.env` that the
  // document has since replaced.
  const settingsFile = settingsPath(baseConfig.recoveryDir);
  const resolved = resolveSettings({ config: baseConfig, settingsFile, now: new Date() });
  const config = resolved.config;
  const log = createLogger(config.logPath);

  // Before anything is scheduled or dumped: the tools the shell calls, where this installation keeps them. A service that starts happily and cannot
  // encrypt is the worst version of this defect - the machine looks protected until the first backup, and the message it leaves names the shell
  // command rather than the directory that was wrong. `once` is the same run by hand, so it is the same check.
  if (options.command === 'run' || options.command === 'once') {
    const missing = missingBackupTools(config);
    if (missing.length > 0) {
      log('service_start_failed', { reason: 'missing-tool', missing, host_bin_dir: config.hostBinDir });
      process.stderr.write(
        `clinic-recovery: the backup tools are not where this installation keeps them: ${missing.join(', ')} under ${config.hostBinDir}. ` +
          'The installer passes the installation root; a by-hand run needs --install-root.\n',
      );
      return 1;
    }
  }

  if (options.command === 'run') {
    const stopping = { value: false };
    let running: { stop: () => void } | null = null;
    const stop = (signal: string) => {
      // An orderly stop, as far as the platform allows one: the run in progress is terminated (so `pg_dump` and `rclone` are not orphaned mid-backup),
      // it records itself as `stopped-by-service`, the loop leaves and the process exits 0 so WinSW does not read a stop as a crash. WinSW's
      // `stoptimeout` is 30 seconds and is what ends the process if even this does not return.
      stopping.value = true;
      log('stop_requested', { signal });
      if (running) running.stop();
    };
    process.on('SIGTERM', () => stop('SIGTERM'));
    process.on('SIGINT', () => stop('SIGINT'));
    process.on('SIGBREAK', () => stop('SIGBREAK'));

    await runServiceLoop({
      config,
      now: () => new Date(),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      isStopping: () => stopping.value,
      // Recorded in the state and the status file, so a proof can compare the account the process runs as with the one the service definition named.
      readAccount: () => readProcessAccount(spawnChild),
      register: (service) => {
        running = service;
      },
      fileExists: defaultFileExists,
      readState,
      writeState,
      writeHeartbeat,
      log,
    });
    return 0;
  }

  if (options.command === 'status') {
    const report = buildStatus({ config, now: new Date(), read: readState(config.statePath), fileExists: defaultFileExists, settingsFile });
    process.stdout.write(`${options.json ? JSON.stringify(report, null, 2) : formatStatus(report)}\n`);
    return exitCodeFor(report);
  }

  if (options.command === 'once') {
    // #960: `once` is the same tick the schedule runs, so it prunes too - with the numbers from the same settings document, or a by-hand run would
    // keep a different policy from the scheduled one.
    const retentionSettings = (): ReturnType<typeof retentionSettingsFrom> => retentionSettingsFrom(settingsPath(config.recoveryDir));
    const service = createRecoveryService({ config, now: () => new Date(), fileExists: defaultFileExists, readState, writeState, writeHeartbeat, log, retentionSettings });
    const result = await service.tick({ daily: options.daily });
    if (!result.ran) {
      process.stderr.write(`clinic-recovery: nothing was run (${result.reason ?? 'unknown'})\n`);
      return 1;
    }
    const attempt = result.attempt;
    process.stdout.write(
      `clinic-recovery: ${attempt?.outcome ?? 'unknown'}${attempt?.reason ? ` (${attempt.reason})` : ''}, ${attempt?.documents ?? 0} document(s), ${attempt?.duration_seconds ?? 0}s\n`,
    );
    return attempt?.outcome === 'success' ? 0 : 1;
  }

  if (options.command === 'check-key') {
    const key = options.key ?? config.keyFile;
    if (!key) {
      process.stderr.write('clinic-recovery: no key to check — pass --key <path> or set RECOVERY_KEY_FILE in the .env\n');
      return 1;
    }
    const state = loadState(config);
    if (!config.targetBashPath) {
      process.stderr.write('clinic-recovery: this installation has no backup disk to check the key against\n');
      return 1;
    }
    const record = await runKeyCheck(
      {
        bash: config.bashExe,
        script: config.checkKeyScript,
        keyPath: key,
        target: config.targetBashPath,
        env: buildChildEnv(config, process.env),
        timeoutMs: config.keyCheckTimeoutMs,
        now: () => new Date(),
        previous: state.key_check,
      },
      spawnChild,
    );
    state.key_check = record;
    writeState(config.statePath, state);
    process.stdout.write(`clinic-recovery: key ${record.outcome}${record.reason ? ` (${record.reason})` : ''}${record.detail ? ` — ${record.detail}` : ''}\n`);
    return record.outcome === 'ok' ? 0 : 1;
  }

  if (options.command === 'rehearse') {
    const state = loadState(config);
    if (!config.keyFile) {
      process.stderr.write('clinic-recovery: this installation names no key media (RECOVERY_KEY_FILE), so nothing can be decrypted and rehearsed\n');
      return 1;
    }
    if (!defaultFileExists(config.keyFile)) {
      state.key_check = absentKeyCheck(new Date(), config.keyFile, state.key_check);
      writeState(config.statePath, state);
      process.stderr.write(`clinic-recovery: the key media is not in the machine (${config.keyFile}), so the rehearsal cannot decrypt anything\n`);
      return 1;
    }
    const record = await runRehearsal({ config, env: buildChildEnv(config, process.env), spawn: spawnChild, now: () => new Date(), log });
    state.rehearsal = record;
    writeState(config.statePath, state);
    process.stdout.write(`clinic-recovery: rehearsal ${record.outcome}${record.reason ? ` (${record.reason})` : ''}${record.record_path ? ` — ${record.record_path}` : ''}\n`);
    return record.outcome === 'passed' ? 0 : 1;
  }

  process.stderr.write('usage: clinic-recovery <run|once|status|check-key|rehearse> [--json] [--daily] [--key <path>] [--env-file <path>]\n');
  return 2;
};

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: Error) => {
    process.stderr.write(`clinic-recovery: ${error.message}\n`);
    process.exitCode = 1;
  });
