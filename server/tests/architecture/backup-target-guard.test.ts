import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { isExecutable, shPath } from '../setup/host-os';

/**
 * T071-01 (079 WP-05): the same-device guard.
 *
 * The failure this file exists for is a false success: the clinic's backup disk is detached, its mount point still exists on the primary
 * disk, rclone writes the dump into it and exits 0, and the run reports a backup while the only copy sits on the disk the backup exists to
 * survive. A false success is worse than a failure because nobody goes looking, so the guard runs before anything is dumped.
 */

const repoRoot = path.resolve(__dirname, '../../..');
const guard = path.join(repoRoot, 'deploy/backup/target-guard.sh');
const backup = path.join(repoRoot, 'deploy/backup/backup.sh');

const run = (args: string[]): { status: number; stdout: string; stderr: string } => {
  try {
    const stdout = execFileSync('sh', args.map(shPath), { encoding: 'utf8', stdio: 'pipe' });
    return { status: 0, stdout, stderr: '' };
  } catch (error: any) {
    return { status: error.status ?? -1, stdout: String(error.stdout ?? ''), stderr: String(error.stderr ?? '') };
  }
};

const deviceOf = (dir: string): string => execFileSync('sh', ['-c', `stat -c %d '${shPath(dir)}'`], { encoding: 'utf8' }).trim();

describe('the backup target guard refuses a target that is not a backup', () => {
  it('is valid shell and executable', () => {
    expect(isExecutable(guard)).toBe(true);
    expect(() => execFileSync('sh', ['-n', guard])).not.toThrow();
  });

  it('fails when the target directory does not exist, and says why', () => {
    const missing = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'guard-')), 'no-such-disk');
    const result = run([guard, missing, os.tmpdir()]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('backup_target_missing');
  });

  it('fails when the target is on the same device as the data, which is the detached-disk case', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-'));
    const data = path.join(root, 'uploads');
    const target = path.join(root, 'backup');
    fs.mkdirSync(data);
    fs.mkdirSync(target);
    expect(deviceOf(target)).toBe(deviceOf(data));
    const result = run([guard, target, data]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain('backup_target_same_device');
    expect(result.stderr).toContain('mount the backup disk');
  });

  it('passes a target on a different device', () => {
    // /dev/shm is a tmpfs on the machines this suite runs on; if it is not a separate device here, the case proves nothing and is skipped.
    const shm = '/dev/shm';
    if (!fs.existsSync(shm) || deviceOf(shm) === deviceOf(os.tmpdir())) return;
    const target = fs.mkdtempSync(path.join(shm, 'guard-'));
    const result = run([guard, target, os.tmpdir()]);
    expect(result.status).toBe(0);
  });

  it('does not fail a WSL2 container on the same device number, and names the check that does enforce it', () => {
    // Docker Desktop reports synthetic device numbers, so a same-device answer there is not evidence. The guard must say that rather than
    // either failing every Windows backup or passing silently: the enforcing check is the host's, deploy/local/backup-target-check.ps1.
    const text = fs.readFileSync(guard, 'utf8');
    const wsl = text.slice(text.indexOf('if [ "$TARGET_DEV" = "$DATA_DEV" ]'));
    expect(wsl).toContain('grep -qi microsoft /proc/version');
    expect(wsl).toContain('backup_target_same_device_unenforceable');
    expect(wsl).toContain('deploy/local/backup-target-check.ps1');
    // The WSL2 branch exits 0; the real-kernel branch exits 3, which is the failure this script exists for.
    expect(wsl).toContain('exit 3');
  });

  it('passes an rclone remote, which has no local device to compare', () => {
    for (const remote of ['r2:clinic-backups', ':s3:bucket/path']) {
      const result = run([guard, remote, os.tmpdir()]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('rclone remote');
    }
  });
});

describe('backup.sh consults the guard before it touches the database', () => {
  it('fails with the target reason and runs nothing else', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-run-'));
    const data = path.join(root, 'uploads');
    const target = path.join(root, 'backup');
    fs.mkdirSync(data);
    fs.mkdirSync(target);
    const bin = path.join(root, 'bin');
    fs.mkdirSync(bin);
    const log = path.join(root, 'called.log');
    // Every tool the script would use after the guard is stubbed, and each records the arguments it was called with: if a dumping, encrypting,
    // uploading or pinging tool runs, the guard did not stop the run.
    for (const tool of ['psql', 'pg_dump', 'pg_restore', 'age', 'rclone', 'curl']) {
      fs.writeFileSync(path.join(bin, tool), `#!/bin/sh\nprintf '%s %s\\n' "${tool}" "$*" >> '${shPath(log)}'\nexit 0\n`, { mode: 0o755 });
    }
    // `node` answers the connection-string parse the script does before the guard. An empty answer would look like "no database to record into"
    // and the row would be skipped for the wrong reason.
    fs.writeFileSync(
      path.join(bin, 'node'),
      `#!/bin/sh\nprintf '%s %s\\n' node "$*" >> '${shPath(log)}'\ncase "$*" in *connection_limit*) printf 'postgresql://clinic_bypass:x@postgres:5432/clinic_system\\n' ;; esac\nexit 0\n`,
      { mode: 0o755 },
    );
    const withStubs = (() => {
      try {
        return {
          status: 0,
          stderr: '',
          stdout: execFileSync('sh', [backup], {
            encoding: 'utf8',
            stdio: 'pipe',
            env: {
              ...process.env,
              PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
              DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:x@postgres:5432/clinic_system',
              BACKUP_AGE_RECIPIENT: 'age1example',
              BACKUP_REMOTE: shPath(target),
              CLINIC_UPLOAD_DIR: shPath(data),
              TARGET_GUARD: shPath(guard),
            },
          }),
        };
      } catch (error: any) {
        return { status: error.status ?? -1, stdout: String(error.stdout ?? ''), stderr: String(error.stderr ?? '') };
      }
    })();
    expect(withStubs.status).toBe(1);
    expect(withStubs.stderr).toContain('"reason":"backup-target"');
    expect(withStubs.stderr).toContain('backup_target_same_device');
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
    // Nothing dumps, encrypts, uploads or pings: the guard stopped the run before any of it.
    for (const tool of ['pg_dump', 'pg_restore', 'age', 'rclone', 'curl']) expect(calls.some((c) => c.startsWith(`${tool} `))).toBe(false);
    // `node` parses the connection string (it does not connect) and the one database call is the record of the refusal - which is the point:
    // a detached disk must leave a row rather than leave the clinic's screen showing the last success (T071-02 review).
    expect(calls.filter((c) => c.startsWith('node '))).toHaveLength(1);
    const psql = calls.filter((c) => c.startsWith('psql '));
    expect(psql).toHaveLength(1);
    expect(psql[0]).toContain('INSERT INTO backup_runs');
    expect(psql[0]).toContain("'backup-target'");
  });
});
