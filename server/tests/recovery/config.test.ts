/**
 * 079 (WP-06): what `clinic-recovery` reads, and what it hands to the shell.
 *
 * Two rules from the installer's own lessons are asserted here, because they are the ones that fail silently on a clinic's machine: every connection
 * string in the `.env` is found rather than listed (a fifth `DATABASE_*` key must not need an edit here), and the paths the shell receives are the
 * Git Bash form of the Windows ones, because `backup.sh` compares devices with `stat` and hands its target to `rclone`, which are two different
 * opinions about what `D:/clinic-backup` means.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import { buildChildEnv, missingBackupTools, parseEnvFile, resolveConfig, toBashPath } from '../../src/recovery/config';

const BUNDLE = path.join('C:\\Program Files\\Kelancare', 'Versions', '1.0.0');
const DATA = 'C:\\ProgramData\\Kelancare';

const baseEnv = (over: Record<string, string> = {}): Record<string, string> => ({
  APP_ENV: 'production',
  DEPLOYMENT_PROFILE: 'local',
  DATABASE_URL: 'postgresql://clinic_app:app%40pass@127.0.0.1:5432/clinic_system?schema=public',
  DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:bypass@127.0.0.1:5432/clinic_system',
  DATABASE_QUEUE_URL: 'postgresql://app_session_store:store@127.0.0.1:5432/clinic_system',
  BACKUP_TARGET_DIR: 'D:/clinic-backup',
  BACKUP_REMOTE: '/backups',
  BACKUP_AGE_RECIPIENT: 'age1example',
  BACKUP_HEARTBEAT_FILE: 'C:\\ProgramData\\Kelancare\\Logs\\backup-last-success',
  STORAGE_DRIVER: 'local',
  UPLOAD_DIR: '/srv/uploads',
  RECOVERY_KEY_FILE: 'E:/clinic-key/clinic-age.key',
  INSTALLATION_ID: 'clinic-4f2a9c1e',
  ...over,
});

const resolve = (over: Record<string, string> = {}) =>
  resolveConfig({
    env: baseEnv(over),
    bundleRoot: BUNDLE,
    installRoot: 'C:\\Program Files\\Kelancare',
    dataRoot: DATA,
    bashExe: 'C:\\Program Files\\Git\\bin\\bash.exe',
    nodeExe: 'C:/Program Files/nodejs/node.exe',
    pgBinDir: 'C:\\Program Files\\Kelancare\\Host\\pgsql\\bin',
    hostBinDir: 'C:\\Program Files\\Kelancare\\Host\\bin',
  });

describe('reading the installation .env', () => {
  it('keeps the value whole: quotes, equals signs, hashes and CRLF', () => {
    const text = ['# a comment', 'A=1', 'B="two words"', 'C=a=b', 'D=p@ss#word', "E='single'", '', 'F=spaced '].join('\r\n');
    const env = parseEnvFile(text);
    expect(env).toEqual({ A: '1', B: 'two words', C: 'a=b', D: 'p@ss#word', E: 'single', F: 'spaced' });
  });

  it('does not treat a # inside a value as a comment, and does not drop the last line for want of a newline', () => {
    expect(parseEnvFile('A=x#y\nB=z')).toEqual({ A: 'x#y', B: 'z' });
  });
});

describe('the paths the shell receives', () => {
  it('turns a Windows path into the Git Bash form, whichever way it was written', () => {
    expect(toBashPath('D:\\clinic-backup')).toBe('/d/clinic-backup');
    expect(toBashPath('D:/clinic-backup')).toBe('/d/clinic-backup');
    expect(toBashPath('C:\\ProgramData\\Kelancare\\Uploads')).toBe('/c/ProgramData/Kelancare/Uploads');
    expect(toBashPath('D:')).toBe('/d');
    expect(toBashPath('D:\\')).toBe('/d');
  });

  it('leaves an already-POSIX path alone, so the same value can be used on both hosts', () => {
    expect(toBashPath('/d/clinic-backup')).toBe('/d/clinic-backup');
    expect(toBashPath('/uploads')).toBe('/uploads');
  });

  it('leaves a UNC share as a share, because /d is not where \\\\server\\share lives', () => {
    expect(toBashPath('\\\\server\\share\\backups')).toBe('//server/share/backups');
  });

  it('refuses a relative path, because the service does not have a working directory to mean by it', () => {
    expect(() => toBashPath('backup')).toThrow(/absolute/);
  });
});

describe('the configuration the service resolves', () => {
  it('takes its paths from the plan tree and nothing from a checkout', () => {
    const config = resolve();
    expect(config.envFile).toBe(path.join(DATA, 'Configuration', '.env'));
    expect(config.uploadsDir).toBe(path.join(DATA, 'Uploads'));
    expect(config.statePath).toBe(path.join(DATA, 'Recovery', 'state.json'));
    expect(config.rehearsalDir).toBe(path.join(DATA, 'Recovery', 'rehearsals'));
    expect(config.logPath).toBe(path.join(DATA, 'Logs', 'clinic-recovery.log'));
    // The scripts are the ones that shipped beside this build, not a path in an operator's environment.
    expect(config.backupScript).toBe(path.join(BUNDLE, 'deploy', 'backup', 'backup.sh'));
    expect(config.checkKeyScript).toBe(path.join(BUNDLE, 'deploy', 'backup', 'check-key.sh'));
    expect(config.restoreScript).toBe(path.join(BUNDLE, 'deploy', 'backup', 'restore.sh'));
    expect(config.appDir).toBe(path.join(BUNDLE, 'server'));
  });

  it('takes the heartbeat path from the .env the API reads, so both sides read one file', () => {
    expect(resolve().heartbeatPath).toBe('C:\\ProgramData\\Kelancare\\Logs\\backup-last-success');
    // An installation that has not been given one gets the native default: under `Recovery`, not `Logs`. The service writes it, and a record of when
    // it last backed up that it can rewrite in a directory it already owns is a record that cannot be trusted against it. And under `published`, the
    // directory the API is granted read on (#956) - the root of Recovery is a file the API cannot open, which is the state this default used to ship.
    expect(resolve({ BACKUP_HEARTBEAT_FILE: '' }).heartbeatPath).toBe(path.join(DATA, 'Recovery', 'published', 'backup-heartbeat'));
  });

  it('is not-configured when the installation has no backup disk, which is a demo installation', () => {
    const config = resolve({ BACKUP_TARGET_DIR: '' });
    expect(config.targetWindowsPath).toBeNull();
    expect(config.targetBashPath).toBeNull();
  });

  it('carries the target in both forms, because each side needs a different one', () => {
    const config = resolve();
    expect(config.targetWindowsPath).toBe('D:/clinic-backup');
    expect(config.targetBashPath).toBe('/d/clinic-backup');
  });

  it('keeps the key media optional: an absent stick is a state, not a startup failure', () => {
    expect(resolve().keyFile).toBe('E:/clinic-key/clinic-age.key');
    expect(resolve({ RECOVERY_KEY_FILE: '' }).keyFile).toBeNull();
  });

  it('has a rehearsal cadence and timeouts, and reads them from the installation when it names them', () => {
    expect(resolve().rehearsalEveryDays).toBe(30);
    expect(resolve({ RECOVERY_REHEARSAL_DAYS: '7' }).rehearsalEveryDays).toBe(7);
    expect(resolve().backupTimeoutMs).toBe(45 * 60 * 1000);
    // Not four hours: a restore of a dump cannot take longer than making it, and a deadline that outlives the thing waiting on it means the waiter is
    // what fails. The proof sets both small in CI for the same reason, one level down.
    expect(resolve().rehearsalTimeoutMs).toBe(45 * 60 * 1000);
    expect(resolve().keyCheckTimeoutMs).toBe(5 * 60 * 1000);
  });

  it('never gives the rehearsal a longer deadline than the backup it is restoring', () => {
    // The relation is the rule; the numbers are one instance of it. A restore that outlives the dump it restores is stuck, and a deadline longer than the
    // thing waiting on it means the waiter fails instead - which is how four hours inside a seventy-five-minute job went unnoticed.
    const config = resolve();
    expect(config.rehearsalTimeoutMs).toBeLessThanOrEqual(config.backupTimeoutMs);
  });

  it('takes every child deadline from the .env, so a proof can set a bound shorter than its own budget', () => {
    const short = resolve({ RECOVERY_BACKUP_TIMEOUT_MINUTES: '10', RECOVERY_REHEARSAL_TIMEOUT_MINUTES: '12', RECOVERY_KEY_CHECK_TIMEOUT_MINUTES: '2' });
    expect(short.backupTimeoutMs).toBe(10 * 60 * 1000);
    expect(short.rehearsalTimeoutMs).toBe(12 * 60 * 1000);
    expect(short.keyCheckTimeoutMs).toBe(2 * 60 * 1000);
  });

  it('refuses a deadline that is not a whole number of minutes, rather than running without one', () => {
    expect(() => resolve({ RECOVERY_BACKUP_TIMEOUT_MINUTES: 'ten' })).toThrow(/RECOVERY_BACKUP_TIMEOUT_MINUTES/);
    expect(() => resolve({ RECOVERY_REHEARSAL_TIMEOUT_MINUTES: '0' })).toThrow(/RECOVERY_REHEARSAL_TIMEOUT_MINUTES/);
    expect(() => resolve({ RECOVERY_KEY_CHECK_TIMEOUT_MINUTES: '1.5' })).toThrow(/RECOVERY_KEY_CHECK_TIMEOUT_MINUTES/);
  });

  it('refuses a rehearsal cadence that is not a number, instead of rehearsing never or hourly', () => {
    expect(() => resolve({ RECOVERY_REHEARSAL_DAYS: 'often' })).toThrow(/RECOVERY_REHEARSAL_DAYS/);
    expect(() => resolve({ RECOVERY_REHEARSAL_DAYS: '0' })).toThrow(/RECOVERY_REHEARSAL_DAYS/);
  });
});

describe('the environment the shell is given', () => {
  it('carries every connection string the .env holds, found rather than listed', () => {
    const env = buildChildEnv(resolve(), { PATH: 'C:\\Windows' });
    expect(env.DATABASE_URL).toContain('clinic_app');
    expect(env.DATABASE_BYPASS_URL).toContain('clinic_bypass');
    // The queue role arrived in #302 and is not named anywhere in the recovery service: it is carried because it is in the file.
    expect(env.DATABASE_QUEUE_URL).toContain('app_session_store');
  });

  it('points the shell at the machine, not at a container', () => {
    const env = buildChildEnv(resolve(), { PATH: 'C:\\Windows' });
    // The target is the disk, not a bind mount that only exists inside compose.
    expect(env.BACKUP_REMOTE).toBe('/d/clinic-backup');
    expect(env.CLINIC_UPLOAD_DIR).toBe('/c/ProgramData/Kelancare/Uploads');
    // The shell runs it with `sh "$TARGET_GUARD"`, so it is the Git Bash form: a backslash is an escape to sh, and this path has spaces in it.
    expect(env.TARGET_GUARD).toBe(toBashPath(path.join(BUNDLE, 'deploy', 'backup', 'target-guard.sh')));
    // `node /manifest.mjs` is a path inside the backup image; natively it is the file that shipped beside the scripts.
    expect(env.MANIFEST_JS).toBe(path.join(BUNDLE, 'deploy', 'backup', 'manifest.mjs'));
    expect(env.APP_DIR).toBe(path.join(BUNDLE, 'server'));
  });

  it('names the backup tools that are not where the installation keeps them, so the service refuses to start', () => {
    // The chosen non-system folder failed its first backup with `age: command not found` inside backup.sh, because the CLI had been told where the
    // bundle is and not where the installation is: it defaulted to `C:\Program Files\Kelancare` and handed the shell a PATH with neither tool on it.
    // This is the question that turns that into a refusal at startup - a file under the directory the installer named, not a lookup on a PATH.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-tools-'));
    try {
      const config = { ...resolve(), hostBinDir: dir };
      expect(missingBackupTools(config)).toEqual([path.join(dir, 'age.exe'), path.join(dir, 'rclone.exe')]);
      fs.writeFileSync(path.join(dir, 'age.exe'), '');
      expect(missingBackupTools(config)).toEqual([path.join(dir, 'rclone.exe')]);
      fs.writeFileSync(path.join(dir, 'rclone.exe'), '');
      expect(missingBackupTools(config)).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('puts the binaries the scripts call in front of the PATH, and keeps the one it inherited', () => {
    const env = buildChildEnv(resolve(), { PATH: 'C:\\Windows' });
    const parts = (env.PATH ?? '').split(';');
    expect(parts[0]).toBe('C:\\Program Files\\Kelancare\\Host\\bin');
    expect(parts[1]).toBe('C:\\Program Files\\Kelancare\\Host\\pgsql\\bin');
    expect(parts).toContain('C:\\Windows');
    expect(parts.some((part) => part.toLowerCase().includes('nodejs'))).toBe(true);
  });

  it('puts Git on the PATH, because psql runs the dump through cmd.exe, which has no bash', () => {
    // `backup.sh` runs the dump from inside psql with `\!`, and `\!` is executed by the C runtime's `system()` - `cmd.exe` on Windows. That child needs
    // `bash` and `cygpath` to exist, and a service's PATH does not carry the installer's. Both of Git's directories are named, from the bash this
    // installation already decided on rather than from a second assumption about where Git lives.
    const parts = (buildChildEnv(resolve(), { PATH: 'C:\Windows' }).PATH ?? '').split(';');
    const bash = resolve().bashExe;
    const gitBin = path.dirname(bash);
    expect(parts).toContain(gitBin);
    expect(parts).toContain(path.join(gitBin, '..', 'usr', 'bin'));
  });

  it('overrides the values that were facts about the container, and leaves the rest of the file as it is', () => {
    const env = buildChildEnv(resolve(), { PATH: 'C:\\Windows' });
    // `/backups` is the bind mount inside compose; on this machine the target is the disk itself.
    expect(env.BACKUP_REMOTE).not.toBe('/backups');
    expect(env.BACKUP_TARGET_DIR).toBe('D:/clinic-backup');
    // Everything else in the file reaches the shell unchanged: the passwords and the recipients are the installation's, not the service's.
    expect(env.BACKUP_AGE_RECIPIENT).toBe('age1example');
    expect(env.INSTALLATION_ID).toBe('clinic-4f2a9c1e');
    expect(env.APP_ENV).toBe('production');
  });

  it("records the installation's own version, not the placeholder the settings template shipped (#1187)", () => {
    // The run that found this had both facts on one machine: `Configuration\installation.json` said 0.1.1 and the backup's manifest said
    // `application.version: "local"`, because `deploy/env.local.example` carries `APP_VERSION=local` and the `.env` won over the record.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-version-'));
    try {
      fs.mkdirSync(path.join(root, 'Configuration'), { recursive: true });
      fs.writeFileSync(path.join(root, 'Configuration', 'installation.json'), JSON.stringify({ version: '0.1.1', installed_at: '2027-01-01T12:23:14Z' }));
      const withRecord = { ...resolve({ APP_VERSION: 'local' }), dataRoot: root };
      expect(buildChildEnv(withRecord, { PATH: 'C:\\Windows' }).APP_VERSION).toBe('0.1.1');

      // A real value the caller set is kept when there is no record to say otherwise - a container build names its own revision.
      const noRecord = path.join(root, 'nothing-here');
      expect(buildChildEnv({ ...resolve({ APP_VERSION: '4bc7173a91f2' }), dataRoot: noRecord }, { PATH: 'C:\\Windows' }).APP_VERSION).toBe('4bc7173a91f2');

      // And a placeholder with no record behind it is not a version: the manifest records none, which is the honest answer, rather than `local`.
      expect(buildChildEnv({ ...resolve({ APP_VERSION: 'local' }), dataRoot: noRecord }, { PATH: 'C:\\Windows' }).APP_VERSION).toBe('');
      expect(buildChildEnv({ ...resolve({ APP_VERSION: 'dev' }), dataRoot: noRecord }, { PATH: 'C:\\Windows' }).APP_VERSION).toBe('');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
