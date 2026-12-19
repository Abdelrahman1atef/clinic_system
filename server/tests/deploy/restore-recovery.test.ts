import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * T039-01 (079 WP-05, spec §19.5 steps 9 and 11): a restore leaves a read-only recovered installation, and it cannot leave one writable.
 *
 * The property under test is the one that matters on the worst day: a restore that does not arm the recovered state must not exit 0, because
 * an installation that comes up writable on replacement hardware while the old host may still be alive is two writable clinics. The arming
 * call is asserted by its arguments (the operator, the reason, and the RESTORED database as DATABASE_URL — the state has to land in the copy
 * it describes, not in whatever database the container happens to point at).
 *
 * Everything is a stub except `node -e`, which `restore.sh` uses to normalise the target URL; the CLI calls are intercepted so the test does
 * not need a built `dist/`.
 */
const RESTORE = path.resolve(__dirname, '../../../deploy/backup/restore.sh');
const posix = (p: string): string => (process.platform === 'win32' ? p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`) : p);
const REAL_NODE = process.execPath;

let tmp: string;
let log: string;

const fake = (name: string, body: string) => fs.writeFileSync(path.join(tmp, 'bin', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-recovery-'));
  fs.mkdirSync(path.join(tmp, 'bin'));
  log = path.join(tmp, 'calls.log');
  fs.writeFileSync(log, '');
  fs.mkdirSync(path.join(tmp, 'remote/hourly'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'remote/hourly/20261217T020000Z.dump.age'), '#key:k1\nPGDMP\n');
  fs.writeFileSync(path.join(tmp, 'remote/hourly/20261217T020000Z.manifest.json.age'), '#key:k1\n{}\n');
  fs.writeFileSync(path.join(tmp, 'key.txt'), '#id:k1\nAGE-SECRET-KEY-1\n', { mode: 0o600 });
  // psql: an empty target, connected as the owner role.
  fake('psql', `case "$*" in\n  *current_user*) printf 'postgres\\n' ;;\n  *pg_class*) printf '0\\n' ;;\n  *) printf '\\n' ;;\nesac\nexit 0`);
  fake('pg_restore', 'echo "pg_restore $*" >> "$FAKE_LOG"\nexit 0');
  fake('rclone', 'exit 0');
  fake('age', 'out=""; last=""; prev=""\nfor a in "$@"; do [ "$prev" = "-o" ] && out="$a"; case "$a" in -*) ;; *) last="$a" ;; esac; prev="$a"; done\nprintf "PGDMP\\n" > "$out"\nexit 0');
  // node: the CLI calls are intercepted and recorded (with the DATABASE_URL they were given); everything else is the real node, because
  // `restore.sh` normalises the target URL with `node -e`.
  fake(
    'node',
    `case "$*" in
  *recovery-arm.js*)
    echo "arm DATABASE_URL=$DATABASE_URL $*" >> "$FAKE_LOG"
    exit "\${FAKE_ARM_STATUS:-0}" ;;
  *dist/cli/*)
    echo "cli $*" >> "$FAKE_LOG"
    exit 0 ;;
  *)
    exec "${posix(REAL_NODE)}" "$@" ;;
esac`,
  );
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const run = (args: string[], env: Record<string, string> = {}) =>
  spawnSync('sh', [posix(RESTORE), ...args.map(posix)], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${posix(path.join(tmp, 'bin'))}:${process.env.PATH}`,
      FAKE_LOG: posix(log),
      DB_APP_PASSWORD: 'app-pw',
      DB_BYPASS_PASSWORD: 'bypass-pw',
      // 079 (#270): a restore rebuilds app_session_store too, so its password is as required as the other two.
      DB_STORE_PASSWORD: 'store-pw',
      ...env,
    },
  });

const DUMP = () => path.join(tmp, 'remote/hourly/20261217T020000Z.dump.age');
const KEY = () => path.join(tmp, 'key.txt');
const TARGET = 'postgresql://owner:pw@db.example:5432/restored';

describe('restore.sh arms the recovered installation', () => {
  it('refuses a restore that does not say who made it', () => {
    const r = run([DUMP(), '--key', KEY(), '--target', TARGET, '--reason', 'disk failure']);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('--operator is required');
    expect(fs.readFileSync(log, 'utf8')).not.toContain('arm ');
    expect(fs.readFileSync(log, 'utf8')).not.toContain('pg_restore');
  });

  it('refuses a restore that does not say why', () => {
    const r = run([DUMP(), '--key', KEY(), '--target', TARGET, '--operator', 'Dr. Sami']);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('--reason is required');
    expect(fs.readFileSync(log, 'utf8')).not.toContain('arm ');
  });

  it('arms the restored database with the operator and the reason, after the data and before the checks', () => {
    const r = run([DUMP(), '--key', KEY(), '--target', TARGET, '--operator', 'Dr. Sami', '--reason', 'machine replaced after disk failure']);
    expect(r.status).toBe(0);
    const calls = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean);
    const arm = calls.find((c) => c.startsWith('arm '));
    expect(arm).toBeDefined();
    // The state has to land in the copy it describes, not in whatever database the container points at.
    expect(arm).toContain('DATABASE_URL=postgresql://owner:pw@db.example:5432/restored');
    expect(arm).toContain('--operator Dr. Sami');
    expect(arm).toContain('--reason machine replaced after disk failure');
    // Order: the data load, then the arming, then the verification that a person reads.
    const at = (prefix: string) => calls.findIndex((c) => c.startsWith(prefix));
    expect(at('pg_restore')).toBeGreaterThanOrEqual(0);
    expect(at('arm ')).toBeGreaterThan(at('pg_restore'));
    expect(at('cli /app/dist/cli/verify-restore')).toBeGreaterThan(at('arm '));
  });

  it('refuses when the arming fails, and says the copy is writable', () => {
    const r = run([DUMP(), '--key', KEY(), '--target', TARGET, '--operator', 'Dr. Sami', '--reason', 'disk failure'], { FAKE_ARM_STATUS: '1' });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('was NOT armed as recovered');
    expect(r.stderr).toContain('writable');
    // The data is restored, so the verification still has to run — but the run must not report success.
    expect(r.stdout).not.toContain('verify-restore: OK');
  });
});
