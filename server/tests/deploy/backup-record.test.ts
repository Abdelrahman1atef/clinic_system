import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { roleStatements } from '../../src/cli/db-roles';

/**
 * T071-02 (079 WP-05): a backup run writes down what it did, where the clinic can read it. Three properties, all of them about the script
 * rather than about a database:
 *
 *  1. every run records an outcome, including a run that aborts before it reaches `fail()` (the record is written from an EXIT trap);
 *  2. a failed run records the reason the alert carried, so the screen and the alert cannot disagree;
 *  3. retention follows the write it is about — this run's own hourly copy — not the last upload of the run.
 */
const SCRIPT = path.resolve(__dirname, '../../../deploy/backup/backup.sh');
const posix = (p: string): string => (process.platform === 'win32' ? p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`) : p);

let tmp: string;
let log: string;

const fake = (name: string, body: string) => fs.writeFileSync(path.join(tmp, 'bin', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-record-'));
  fs.mkdirSync(path.join(tmp, 'bin'));
  log = path.join(tmp, 'calls.log');
  fs.writeFileSync(log, '');
  fake('psql', `echo "psql $*" >> "$FAKE_LOG"\ncase "$*" in *rolbypassrls*) printf '%s\\n' "$FAKE_BYPASS_OK" ;; esac\nexit 0`);
  for (const tool of ['pg_dump', 'pg_restore', 'age', 'rclone', 'curl']) fake(tool, `echo "${tool} $*" >> "$FAKE_LOG"\nexit 0`);
  fs.writeFileSync(path.join(tmp, 'target-guard.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const run = (over: { statusFile?: string; TMPDIR?: string } = {}) => {
  const bin = posix(path.join(tmp, 'bin'));
  const result = spawnSync('sh', [posix(SCRIPT)], {
    env: {
      ...process.env,
      ...(over.TMPDIR ? { TMPDIR: over.TMPDIR } : {}),
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_LOG: posix(log),
      FAKE_BYPASS_OK: 'f',
      DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:pw@db.example:5432/clinic?schema=public',
      BACKUP_AGE_RECIPIENT: 'age1fake',
      BACKUP_REMOTE: posix(path.join(tmp, 'remote')),
      BACKUP_HEARTBEAT_FILE: over.statusFile ?? posix(path.join(tmp, 'status.json')),
      TARGET_GUARD: posix(path.join(tmp, 'target-guard.sh')),
    },
    encoding: 'utf8',
  });
  return { status: result.status, stderr: result.stderr, calls: fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) };
};

describe('backup.sh records what the run did (T071-02)', () => {
  it('records the failed run with the reason the alert carried', () => {
    const r = run();
    expect(r.status).toBe(1);
    const insert = r.calls.filter((c) => c.includes('INSERT INTO backup_runs'));
    expect(insert).toHaveLength(1);
    expect(insert[0]).toContain("'failed'");
    expect(insert[0]).toContain("NULLIF('rls-bypass-missing','')");
    // The row is not written when the run cannot reach the database at all: the status file is what the clinic's health check reads then.
    expect(fs.readFileSync(path.join(tmp, 'status.json'), 'utf8')).toContain('"outcome":"failed"');
    expect(fs.readFileSync(path.join(tmp, 'status.json'), 'utf8')).toContain('"reason":"rls-bypass-missing"');
  });

  it('cannot change the exit code, even when the record itself cannot be written', () => {
    // The insert fails here; the status file is unwritable too. The run must still end exactly as it would have: exit 1, with the alert line it
    // always wrote. A backup that failed must not look like a success because the bookkeeping was the last thing that ran.
    fs.writeFileSync(path.join(tmp, 'bin', 'psql'), `#!/bin/sh\necho "psql $*" >> "$FAKE_LOG"\ncase "$*" in *rolbypassrls*) printf '%s\\n' "$FAKE_BYPASS_OK" ;; *INSERT*) exit 1 ;; esac\nexit 0\n`, { mode: 0o755 });
    const r = run({ statusFile: path.join(tmp, 'no-such-dir', 'status.json') });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('"event":"backup_failed"');
    expect(r.stderr).toContain('"event":"backup_record_failed"');
    // The trap sets the exit status explicitly after recording and cleaning up, so neither can leak into it.
    const script = fs.readFileSync(SCRIPT, 'utf8');
    const trap = script.slice(script.indexOf('record_run() {'), script.indexOf('trap on_exit EXIT'));
    expect(trap).toContain('RC=$?');
    expect(trap).toContain('exit "$RC"');
    // Both writes inside the record are guarded, so neither can abort the trap before the other runs.
    expect(trap).toContain('>/dev/null \\\n      || echo');
    expect(trap).toContain('2>/dev/null \\\n      || echo');
  });

  it('records every exit path, and every failure helper hands over its reason', () => {
    const script = fs.readFileSync(SCRIPT, 'utf8');
    // The record is a trap on EXIT, and it decides the outcome from the exit code.
    expect(script).toMatch(/trap on_exit EXIT/);
    expect(script).toMatch(/if \[ "\$RC" = "0" \]; then OUTCOME=success/);
    // One INSERT, shared by both outcomes - not a success-only path that a failure could skip.
    expect(script.match(/INSERT INTO backup_runs/g)).toHaveLength(1);
    // Every helper that can end the run must hand the record its reason. Counting the assignments in the file would pass while one helper was
    // missed (that is what happened: `fail_files` set its own `REASON`), so each function body is checked for its own assignment.
    const body = (name: string) => {
      const start = script.indexOf(`${name}() {`);
      expect(start).toBeGreaterThan(-1);
      return script.slice(start, script.indexOf('\n}', start));
    };
    for (const name of ['fail', 'fail_with_detail', 'fail_files']) expect(body(name)).toContain('FAIL_REASON="$1"');
  });

  it('still cleans up the work directory the run made', () => {
    // The record was added as a second EXIT trap, and a second `trap ... EXIT` replaces the first - so the cleanup silently stopped running and
    // one dump-sized directory leaked per hour into a container that is never recreated. `mktemp -d` honours TMPDIR, so the run's own temporary
    // directory is the whole of this directory.
    const scratch = path.join(tmp, 'scratch');
    fs.mkdirSync(scratch);
    const r = run({ TMPDIR: posix(scratch) });
    expect(r.status).toBe(1);
    expect(fs.readdirSync(scratch)).toEqual([]);
  });

  it('leaves the record readable by the application and writable only by the backup container', () => {
    // Asserted on the statements the CLI runs, not on the text of the file: the revokes are generated from the table lists now, so a grep for the
    // literal fails while the grant is right - which is what happened, and the negative assertion below passed because the string was absent from the
    // file entirely rather than because the privilege was.
    const statements = roleStatements({}).join('\n');
    // The screen reads it: no REVOKE SELECT. The application cannot author it: INSERT, UPDATE and DELETE go.
    expect(statements).toContain('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.backup_runs FROM clinic_app');
    // The bypass role appends: it keeps INSERT, loses the rest.
    expect(statements).toContain('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.backup_runs FROM clinic_bypass');
    expect(statements).not.toContain('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.backup_runs FROM clinic_bypass');
  });

  it('records a run stopped by a signal, and still cleans up after it', async () => {
    // #222: `docker compose stop` sends SIGTERM, and an EXIT trap does not run for a signal - so a run stopped in the middle left no row, no status
    // file and its work directory behind, which on the screen looks exactly like a run that never started. The script turns the signal into an exit,
    // which the one trap does handle, and names the reason instead of `unexpected-exit`.
    const scratch = path.join(tmp, 'scratch');
    fs.mkdirSync(scratch);
    const statusFile = posix(path.join(tmp, 'status.json'));
    const bin = posix(path.join(tmp, 'bin'));
    // The dump session never finishes on its own, so the run is genuinely in the middle when the signal arrives. The script runs it in the
    // background and waits on it, which is what lets the trap fire while it is still running.
    fake('psql', `echo "psql $*" >> "$FAKE_LOG"\ncase "$*" in *rolbypassrls*) printf '%s\\n' "$FAKE_BYPASS_OK" ;; *-o*) while :; do sleep 1; done ;; esac\nexit 0`);
    const child = spawn('sh', [posix(SCRIPT)], {
      env: {
        ...process.env,
        TMPDIR: posix(scratch),
        PATH: `${bin}:${process.env.PATH}`,
        FAKE_LOG: posix(log),
        // The bypass check passes, so the run reaches the dump and is genuinely in the middle when the signal arrives.
        FAKE_BYPASS_OK: 't',
        DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:pw@db.example:5432/clinic?schema=public',
        BACKUP_AGE_RECIPIENT: 'age1fake',
        BACKUP_REMOTE: posix(path.join(tmp, 'remote')),
        BACKUP_HEARTBEAT_FILE: statusFile,
        TARGET_GUARD: posix(path.join(tmp, 'target-guard.sh')),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
    // The dump session is the `-o` invocation; wait until it has started before signalling, so the run is in the middle rather than before it.
    for (let i = 0; i < 100 && !fs.readFileSync(log, 'utf8').includes(' -o '); i += 1) await new Promise((r) => setTimeout(r, 50));
    expect(fs.readFileSync(log, 'utf8')).toContain(' -o ');
    child.kill('SIGTERM');
    expect(await exited).toBe(143);
    const calls = fs.readFileSync(log, 'utf8');
    const insert = calls.split('\n').filter((line) => line.includes('INSERT INTO backup_runs'));
    expect(insert).toHaveLength(1);
    expect(insert[0]).toContain("'failed'");
    expect(insert[0]).toContain("'stopped-by-signal'");
    expect(JSON.parse(fs.readFileSync(statusFile, 'utf8')).reason).toBe('stopped-by-signal');
    expect(fs.readdirSync(scratch)).toEqual([]);
  }, 20_000);

  it('runs retention after this run\'s hourly copy exists, and no longer behind the rest of the run', () => {
    const script = fs.readFileSync(SCRIPT, 'utf8');
    const at = (needle: string) => {
      const i = script.indexOf(needle);
      expect(i).toBeGreaterThan(-1);
      return i;
    };
    const hourly = at('upload-manifest-hourly');
    const retention = at('rclone delete --min-age 48h "$BACKUP_REMOTE/hourly/"');
    const daily = at('upload-dump-daily');
    const documents = at('upload-document');
    expect(retention).toBeGreaterThan(hourly);
    expect(retention).toBeLessThan(daily);
    expect(retention).toBeLessThan(documents);
  });
});
