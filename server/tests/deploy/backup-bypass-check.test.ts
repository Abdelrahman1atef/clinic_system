import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * D3 P1: the backup is dumped with --enable-row-security as the bypass role, so a role that does not really bypass the tenant policies would
 * produce a partial (empty) dump AND a manifest that agrees with it. backup.sh checks the role first and fails loudly - before any dump, upload or
 * heartbeat. Run against fake `psql`, `pg_dump`, `pg_restore`, `age`, `rclone` and `curl` that record their calls.
 */
const SCRIPT = path.resolve(__dirname, '../../../deploy/backup/backup.sh');
const posix = (p: string): string => (process.platform === 'win32' ? p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`) : p);

let tmp: string;
let log: string;

const fake = (name: string, body: string) => fs.writeFileSync(path.join(tmp, 'bin', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-sh-'));
  fs.mkdirSync(path.join(tmp, 'bin'));
  log = path.join(tmp, 'calls.log');
  fs.writeFileSync(log, '');
  // psql: the role check answers $FAKE_BYPASS_OK, a verdict rather than a boolean now - `ok-group` is what the query says for a role that is a member
  // of clinic_rls_bypass with every policy in place, and anything else names the clause that failed. Every other call (the snapshot session) is only
  // recorded and produces no dump marker.
  fake('psql', `echo "psql $*" >> "$FAKE_LOG"\ncase "$*" in *rolbypassrls*) printf '%s\n' "$FAKE_BYPASS_OK" ;; esac\nexit 0`);
  for (const tool of ['pg_dump', 'pg_restore', 'age', 'rclone', 'curl']) fake(tool, `echo "${tool} $*" >> "$FAKE_LOG"\nexit 0`);
  // T071-01: backup.sh asks the target guard first. Its own suite (tests/architecture/backup-target-guard.test.ts) proves what it decides;
  // here it is a stub that passes, so this suite still tests the bypass check and nothing else.
  fs.writeFileSync(path.join(tmp, 'target-guard.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const run = (bypassOk: string) => {
  const bin = posix(path.join(tmp, 'bin'));
  const result = spawnSync('sh', [posix(SCRIPT)], {
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_LOG: posix(log),
      FAKE_BYPASS_OK: bypassOk,
      DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:pw@db.example:5432/clinic?schema=public',
      BACKUP_AGE_RECIPIENT: 'age1fake',
      BACKUP_REMOTE: posix(path.join(tmp, 'remote')),
      BACKUP_HEARTBEAT_URL: 'https://heartbeat.example/ping',
      TARGET_GUARD: posix(path.join(tmp, 'target-guard.sh')),
    },
    encoding: 'utf8',
  });
  return { status: result.status, stderr: result.stderr, calls: fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) };
};

describe('backup.sh refuses a bypass role that does not bypass (D3 P1)', () => {
  it('fails with a structured alert before any dump, upload or heartbeat when the role check says no', () => {
    const r = run('missing-membership:clinic_bypass');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('"event":"backup_failed"');
    expect(r.stderr).toContain('"reason":"rls-bypass-missing"');
    // The role check, and then only the T071-02 record of the failed run: no snapshot session, no dump, no upload, no heartbeat. The record
    // is written from the EXIT trap, which is exactly the path this test exercises.
    // The verdict reaches the alert: the sentence the database gave, not a bare reason code.
    expect(r.stderr).toContain('missing-membership:clinic_bypass');
    const psql = r.calls.filter((c) => c.startsWith('psql'));
    expect(psql).toHaveLength(2);
    // The call is logged with its whole argument list, which now carries a multi-line query - so the assertion is on the line the log holds: the flags
    // psql is given, and `-c` with the query on the next line of the same call.
    expect(psql[0]).toBe('psql -w -X -A -t -v ON_ERROR_STOP=1 -c SELECT CASE');
    expect(psql[1]).toContain('INSERT INTO backup_runs');
    for (const tool of ['pg_dump', 'pg_restore', 'age ', 'rclone', 'curl']) expect(r.calls.some((c) => c.startsWith(tool))).toBe(false);
  });

  it('#206: a psql that exits non-zero is reported as not examined, not as a verdict about the role', () => {
    // The class #206 names: the check could not examine its subject and said something about the subject instead. Every non-zero status means no
    // answer was read - 1 a fatal error of psql's own, 2 a connection that went bad, 3 a script error under ON_ERROR_STOP, 127 command not found -
    // and a role that really does not bypass still answers with a row and exits 0, so it can never reach this path.
    for (const status of [1, 2, 3, 127]) {
      fake('psql', `echo "psql $*" >> "$FAKE_LOG"\nexit ${status}`);
      const r = run('');
      expect({ status, exit: r.status }).toEqual({ status, exit: 1 });
      expect({ status, reason: r.stderr.includes('"reason":"rls-bypass-not-examined"') }).toEqual({ status, reason: true });
      expect({ status, names: r.stderr.includes(`psql exited ${status}`) }).toEqual({ status, names: true });
      for (const tool of ['pg_dump', 'pg_restore', 'age ', 'rclone', 'curl']) expect(r.calls.some((c) => c.startsWith(tool))).toBe(false);
    }
  });

  it('#206: with no psql to run at all, the refusal names the client it could not run rather than judging the role', () => {
    // The branch that decides between the other two, exercised rather than asserted as text: a PATH holding the script's own tools and no psql.
    const bare = path.join(tmp, 'bare');
    fs.mkdirSync(bare);
    const wanted = ['sh', 'mktemp', 'date', 'sed', 'tr', 'head', 'cut', 'grep', 'cat', 'rm', 'mkdir', 'dirname', 'basename', 'sleep', 'sort', 'wc', 'awk', 'chmod', 'ls', 'cp', 'mv', 'touch', 'id', 'uname', 'expr', 'tee'];
    for (const name of wanted) {
      const found = ['/bin', '/usr/bin'].map((dir) => path.join(dir, name)).find((candidate) => fs.existsSync(candidate));
      if (found) fs.symlinkSync(found, path.join(bare, name));
    }
    // `node` is wherever this test process is running from - the script reads the connection string with it before the bypass check.
    fs.symlinkSync(process.execPath, path.join(bare, 'node'));
    const result = spawnSync('/bin/sh', [posix(SCRIPT)], {
      env: {
        ...process.env,
        PATH: bare,
        FAKE_LOG: posix(log),
        DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:pw@db.example:5432/clinic?schema=public',
        BACKUP_AGE_RECIPIENT: 'age1fake',
        BACKUP_REMOTE: posix(path.join(tmp, 'remote')),
        TARGET_GUARD: posix(path.join(tmp, 'target-guard.sh')),
      },
      encoding: 'utf8',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('"reason":"rls-bypass-not-examined"');
    // The sentence changed with #561: "not on PATH" was what a clinic's service reported for a psql that was on PATH and unreachable by its account.
    // What the case is about is that the refusal names the client and says the check could not examine its subject - not the wording that does it.
    expect(result.stderr).toContain('the database client could not be run: psql');
    expect(result.stderr).toContain('it is not executable by the account this backup runs as');
    // The property: no verdict about the role, and nothing started.
    expect(result.stderr).not.toContain('rls-bypass-missing');
    expect(fs.readFileSync(log, 'utf8')).not.toContain('pg_dump');
  });

  it('fails too when the check returns nothing usable', () => {
    const r = run('');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('"reason":"rls-bypass-missing"');
  });

  it('checks superuser / BYPASSRLS / group membership AND the presence of every rls_bypass policy in one query', () => {
    const script = fs.readFileSync(SCRIPT, 'utf8');
    // The query answers a sentence now, one clause per answer, so the needles are the clauses rather than the old single boolean expression.
    for (const needle of [
      'r.rolsuper',
      'r.rolbypassrls',
      "pg_has_role(current_user, 'clinic_rls_bypass', 'MEMBER')",
      "p.policyname = 'rls_bypass'",
      'c.relrowsecurity',
      "'ok-group'",
    ]) {
      expect(script).toContain(needle);
    }
    expect(script.indexOf('rls-bypass-missing')).toBeLessThan(script.indexOf('pg_export_snapshot'));
  });

  it('goes on to the dump when the role does bypass (the fake dump never writes its marker, so it stops there)', () => {
    const r = run('ok-group');
    expect(r.stderr).not.toContain('rls-bypass');
    expect(r.stderr).toContain('"reason":"pg_dump"');
    expect(r.calls.filter((c) => c.startsWith('psql')).length).toBeGreaterThanOrEqual(2); // the role check, then the snapshot session
  });
});
