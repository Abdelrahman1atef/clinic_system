import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { roleStatements } from '../../src/cli/db-roles';
import { classifyBackupResult } from '../../src/recovery/run';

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

// #222: the runs that get signalled need the real phases to be slow, so each test fakes the one tool its phase calls. Every fake below is a tool the
// script runs; nothing here stubs the script itself.
//
// A dump session that finishes: it leaves the marker the script checks, and the manifest file at the path it was handed.
const dumpCompletes = () => fake('psql', `echo "psql $*" >> "$FAKE_LOG"
case "$*" in *rolbypassrls*) printf '%s\\n' "$FAKE_BYPASS_OK"; exit 0 ;; esac
# The output path is found by looking for the argument that IS \`-o\`, never by matching it inside the joined arguments: the record INSERT carries a temp
# path, and \`mkdtempSync(..., 'backup-record-')\` appends six random characters - when the first is \`o\` the path contains \`-o\` and a \`*-o*\` pattern
# turns a completed dump into a hang (#252).
OUT=""; PREV=""
for A in "$@"; do [ "$PREV" = "-o" ] && OUT="$A"; PREV="$A"; done
if [ -n "$OUT" ]; then : > "$(dirname "$OUT")/dump.ok"; : > "$OUT"; fi
exit 0`);

// A dump session that never finishes: the run is genuinely in the middle when the signal arrives.
const dumpHangs = () => fake('psql', `echo "psql $*" >> "$FAKE_LOG"
case "$*" in *rolbypassrls*) printf '%s\\n' "$FAKE_BYPASS_OK"; exit 0 ;; esac
OUT=""; PREV=""
for A in "$@"; do [ "$PREV" = "-o" ] && OUT="$A"; PREV="$A"; done
[ -n "$OUT" ] && sleep 60
exit 0`);

// `age` writes a ciphertext header, because the script checks the bytes before calling a document encrypted.
const ageWritesCiphertext = () => fake('age', `echo "age $*" >> "$FAKE_LOG"
OUT=""; PREV=""; for A in "$@"; do [ "$PREV" = "-o" ] && OUT="$A"; PREV="$A"; done
[ -n "$OUT" ] && printf 'age-encryption.org/v1\\n' > "$OUT"
exit 0`);

// The remote, with the upload phase optionally slow - the phase the reviewer measured the handler arriving 4 s late in.
const remoteCompletes = (copytoSleepSeconds = 0) => fake('rclone', `echo "rclone $*" >> "$FAKE_LOG"
case "$*" in
  *"lsf -R --files-only"*) printf 'a.age\\nb.age\\n' ;;
  lsf*) : ;;
  copyto*) ${copytoSleepSeconds ? `sleep ${copytoSleepSeconds}` : ':'} ;;
esac
exit 0`);

// A remote whose document upload fails: the dump goes up, then the first document does not. `message` is what rclone writes to stderr about it, and
// an empty one is the case that matters - a tool that dies under a permission error frequently says nothing at all.
const remoteFailsDocuments = (message = '') => fake('rclone', `echo "rclone $*" >> "$FAKE_LOG"
case "$*" in
  *"lsf -R --files-only"*) printf 'a.age\\nb.age\\n' ;;
  lsf*) : ;;
  copyto*) case "$*" in *"/files/"*) ${message ? `printf '%s\\n' ${JSON.stringify(message)} >&2` : ':'}; exit 1 ;; esac ;;
esac
exit 0`);

// `/manifest.mjs` is an absolute path inside the image, so the only way to let the run pass that step is a `node` that answers for it and defers to
// the real one for the `-e` script `libpq_url` runs.
const nodeDefers = () => fake('node', `case "$1" in -e) exec "${posix(process.execPath)}" "$@" ;; *) exit 0 ;; esac`);

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-record-'));
  fs.mkdirSync(path.join(tmp, 'bin'));
  log = path.join(tmp, 'calls.log');
  fs.writeFileSync(log, '');
  fake('psql', `echo "psql $*" >> "$FAKE_LOG"\ncase "$*" in *rolbypassrls*) printf '%s\\n' "$FAKE_BYPASS_OK" ;; esac\nexit 0`);
  for (const tool of ['pg_dump', 'pg_restore', 'age', 'rclone', 'curl']) fake(tool, `echo "${tool} $*" >> "$FAKE_LOG"\nexit 0`);
  // `pg_restore --list` has to print a table of contents, because backup.sh reads it twice: once as the dump's integrity check and once to prove the queue's
  // schema is in the archive (#279 part 2 - the check that stops the next permission error from being answered with `--exclude-schema`). A fake that prints
  // nothing makes the second one fail, which is what this line models.
  fake('pg_restore', `echo "pg_restore $*" >> "$FAKE_LOG"\nprintf '%s\\n' '5; 2615 16389 SCHEMA - pgboss postgres' '6; 1259 16390 TABLE pgboss queue postgres'\nexit 0`);
  fs.writeFileSync(path.join(tmp, 'target-guard.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const run = (over: { statusFile?: string; TMPDIR?: string; extraEnv?: Record<string, string> } = {}) => {
  const bin = posix(path.join(tmp, 'bin'));
  const result = spawnSync('sh', [posix(SCRIPT)], {
    env: {
      ...process.env,
      ...(over.TMPDIR ? { TMPDIR: over.TMPDIR } : {}),
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_LOG: posix(log),
      FAKE_BYPASS_OK: 'missing-membership:clinic_bypass',
      DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:pw@db.example:5432/clinic?schema=public',
      BACKUP_AGE_RECIPIENT: 'age1fake',
      BACKUP_REMOTE: posix(path.join(tmp, 'remote')),
      BACKUP_HEARTBEAT_FILE: over.statusFile ?? posix(path.join(tmp, 'status.json')),
      TARGET_GUARD: posix(path.join(tmp, 'target-guard.sh')),
      ...over.extraEnv,
    },
    encoding: 'utf8',
  });
  return { status: result.status, stderr: result.stderr, stdout: result.stdout ?? '', calls: fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) };
};

// #222: a signalled run is spawned detached and killed as a group afterwards. A phase left running would keep this process's pipe open, which is how
// this file failed to exit once: the fake dump was still sleeping when the test ended.
const spawnRun = (extraEnv: Record<string, string> = {}) => {
  const bin = posix(path.join(tmp, 'bin'));
  const child = spawn('sh', [posix(SCRIPT)], {
    detached: true,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_LOG: posix(log),
      // The bypass check passes, so the run reaches the phase under test rather than failing before it. `ok-group` is the answer the real query
      // gives a role that is a member of clinic_rls_bypass: the check reads a verdict now, and anything outside `ok-*` stops the run before the dump.
      FAKE_BYPASS_OK: 'ok-group',
      DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:pw@db.example:5432/clinic?schema=public',
      BACKUP_AGE_RECIPIENT: 'age1fake',
      BACKUP_REMOTE: posix(path.join(tmp, 'remote')),
      BACKUP_HEARTBEAT_FILE: posix(path.join(tmp, 'status.json')),
      TARGET_GUARD: posix(path.join(tmp, 'target-guard.sh')),
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.resume();
  child.stderr?.resume();
  // Bounded, so a run that somehow ignores the signal fails with a sentence instead of jest's opaque timeout.
  const exited = Promise.race([
    new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code))),
    new Promise<number | null>((_resolve, reject) => setTimeout(() => reject(new Error('the run did not exit after SIGTERM')), 15_000).unref()),
  ]);
  const killGroup = () => {
    try {
      process.kill(-(child.pid as number), 'SIGKILL');
    } catch {
      // The group is already gone; nothing to clean up.
    }
  };
  return { child, exited, killGroup };
};

const waitForCall = async (needle: string) => {
  for (let i = 0; i < 200 && !fs.readFileSync(log, 'utf8').includes(needle); i += 1) await new Promise((r) => setTimeout(r, 50));
  expect(fs.readFileSync(log, 'utf8')).toContain(needle);
};

const waitForCount = async (needle: string, count: number) => {
  const hits = () => fs.readFileSync(log, 'utf8').split('\n').filter((line) => line.includes(needle)).length;
  for (let i = 0; i < 200 && hits() < count; i += 1) await new Promise((r) => setTimeout(r, 50));
  expect(hits()).toBeGreaterThanOrEqual(count);
};

const inserts = () => fs.readFileSync(log, 'utf8').split('\n').filter((line) => line.includes('INSERT INTO backup_runs'));
const status = () => JSON.parse(fs.readFileSync(path.join(tmp, 'status.json'), 'utf8'));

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
    // missed (that is what happened: `fail_files` set its own `REASON`), so each function body is checked for its own assignment. The reason also
    // goes to the run's state file, because the body is a background job now and the trap cannot read its variables.
    const body = (name: string) => {
      const start = script.indexOf(`${name}() {`);
      expect(start).toBeGreaterThan(-1);
      return script.slice(start, script.indexOf('\n}', start));
    };
    for (const name of ['fail', 'fail_with_detail', 'fail_files']) {
      expect(body(name)).toContain('FAIL_REASON="$1"');
      expect(body(name)).toContain('state_set reason');
    }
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

  it('records a completed run with the document count it actually mirrored', () => {
    // The body is a background job, so the count reaches the trap through the file the body writes, not through a variable. This is the test that
    // the file is written and read: with the variable alone the row would say 0 documents for a run that mirrored two.
    const uploads = path.join(tmp, 'uploads');
    fs.mkdirSync(uploads);
    fs.writeFileSync(path.join(uploads, 'scan-1.pdf'), 'x');
    fs.writeFileSync(path.join(uploads, 'scan-2.pdf'), 'x');
    dumpCompletes();
    ageWritesCiphertext();
    remoteCompletes();
    nodeDefers();
    const r = run({ extraEnv: { CLINIC_UPLOAD_DIR: posix(uploads), FAKE_BYPASS_OK: 'ok-group' } });
    expect(r.status).toBe(0);
    const insert = inserts();
    expect(insert).toHaveLength(1);
    expect(insert[0]).toContain("'success'");
    // The count is the last column of the row, and the connection string is the last argument of the call - psql's own rule, visible in the logged
    // line: everything after the database name is ignored on Windows, so the URL goes last and the count stays where the row puts it.
    // T092: the document count is followed by the attempt id and the scope, and the connection string is still the last argument of the call.
    expect(insert[0]).toMatch(/, 2, NULLIF\('',''\), 'database_and_documents'\) postgresql:/);
    expect(status()).toMatchObject({ outcome: 'success', documents: 2 });
    expect(r.calls.filter((c) => c.includes('files/scan-1.pdf.age'))).toHaveLength(1);
    expect(r.calls.filter((c) => c.includes('files/scan-2.pdf.age'))).toHaveLength(1);
  });

  it('names the document and rclone\'s own line when a document upload fails (#600)', () => {
    // The run used to say only `upload-document`, with documents: 0 - the same sentence whether the account could not read a document or could not write
    // the target. The restore leg spent a round trip on that ambiguity, so the failure carries both facts: which document, and what rclone said.
    const uploads = path.join(tmp, 'uploads');
    fs.mkdirSync(uploads);
    fs.writeFileSync(path.join(uploads, 'scan-1.pdf'), 'x');
    dumpCompletes();
    ageWritesCiphertext();
    remoteFailsDocuments('ERROR : scan-1.pdf.age: Failed to copy: Access is denied.');
    nodeDefers();
    const r = run({ extraEnv: { CLINIC_UPLOAD_DIR: posix(uploads), FAKE_BYPASS_OK: 'ok-group' } });

    expect(r.status).toBe(1);
    expect(status()).toMatchObject({ outcome: 'failed', reason: 'upload-document' });
    // The screen reads the row, the operator greps the alert: both carry the sentence, so they cannot disagree about it.
    expect(inserts()[0]).toContain('upload-document');
    expect(inserts()[0]).toContain("'scan-1.pdf: ERROR : scan-1.pdf.age: Failed to copy: Access is denied.'");
    expect(r.stderr).toContain('"detail":"scan-1.pdf: ERROR : scan-1.pdf.age: Failed to copy: Access is denied."');
  });

  it('says what a failed run covered, and the service reads the same answer (#887)', () => {
    // The row said `database_and_documents` and the service said `unknown` about one run, because the shell printed its scope only after a success.
    const uploads = path.join(tmp, 'uploads');
    fs.mkdirSync(uploads);
    fs.writeFileSync(path.join(uploads, 'scan-1.pdf'), 'x');
    dumpCompletes();
    ageWritesCiphertext();
    remoteFailsDocuments('ERROR : Access is denied.');
    nodeDefers();
    const r = run({ extraEnv: { CLINIC_UPLOAD_DIR: posix(uploads), FAKE_BYPASS_OK: 'ok-group' } });

    expect(r.status).toBe(1);
    expect(inserts()[0]).toContain("'database_and_documents'");
    expect(status()).toMatchObject({ outcome: 'failed', scope: 'database_and_documents' });
    expect(classifyBackupResult({ code: r.status, timedOut: false, stdout: r.stdout, stderr: r.stderr })).toMatchObject({
      outcome: 'failed', reason: 'upload-document', scope: 'database_and_documents', documents: 0,
    });
  });

  it.each([
    ['quotes and a Windows path', 'ERROR : "D:\\clinic data\\scan": Access is denied.', 'scan-1.pdf: ERROR : "D:\\clinic data\\scan": Access is denied.'],
    ['a quote where the text is cut', `${'x'.repeat(487)}"tail`, `scan-1.pdf: ${'x'.repeat(487)}"`],
  ])('writes the detail into the status file as readable JSON: %s (#953)', (_what, message, detail) => {
    const uploads = path.join(tmp, 'uploads');
    fs.mkdirSync(uploads);
    fs.writeFileSync(path.join(uploads, 'scan-1.pdf'), 'x');
    dumpCompletes();
    ageWritesCiphertext();
    fs.writeFileSync(path.join(tmp, 'said'), message);
    fake('rclone', `case "$*" in copyto*/files/*) cat "${posix(path.join(tmp, 'said'))}" >&2; exit 1 ;; esac\nexit 0`);
    nodeDefers();
    const r = run({ extraEnv: { CLINIC_UPLOAD_DIR: posix(uploads), FAKE_BYPASS_OK: 'ok-group' } });

    expect(r.status).toBe(1);
    expect(status()).toMatchObject({ reason: 'upload-document', detail });
    const alert = r.stderr.split('\n').find((line) => line.includes('"event":"backup_failed"'))!;
    expect(JSON.parse(alert).detail).toBe(`scan-1.pdf: ${message}`);
  });

  it('names the document alone when rclone dies without a word (#600)', () => {
    // A silent tool is what an ACL or permission failure looks like, so this is the shape the detail was built for and the one it must not go quiet in:
    // `scan-1.pdf: ` - a name and a colon - reads as a truncation, and the path is the fact the reader needs. Nothing is invented in place of the
    // missing message; the reason code already says what failed.
    const uploads = path.join(tmp, 'uploads');
    fs.mkdirSync(uploads);
    fs.writeFileSync(path.join(uploads, 'scan-1.pdf'), 'x');
    dumpCompletes();
    ageWritesCiphertext();
    remoteFailsDocuments();
    nodeDefers();
    const r = run({ extraEnv: { CLINIC_UPLOAD_DIR: posix(uploads), FAKE_BYPASS_OK: 'ok-group' } });

    expect(r.status).toBe(1);
    expect(status()).toMatchObject({ outcome: 'failed', reason: 'upload-document' });
    expect(inserts()[0]).toContain("'scan-1.pdf'");
    expect(inserts()[0]).not.toContain('the tool gave no message');
    expect(r.stderr).toContain('"detail":"scan-1.pdf"');
  });

  it('carries the attempt id and the scope into the row, the heartbeat and the output', () => {
    // T092: the identity is minted by the recovery service and reaches the shell in the environment; the scope is decided by the shell from the same
    // facts the mirror acts on. Both have to appear in all three records, or the service and the screen cannot be correlated with the artifact.
    const uploads = path.join(tmp, 'uploads');
    fs.mkdirSync(uploads);
    dumpCompletes();
    ageWritesCiphertext();
    remoteCompletes();
    nodeDefers();
    const statusFile = path.join(tmp, 'status.json');
    const r = run({ statusFile: posix(statusFile), extraEnv: { CLINIC_UPLOAD_DIR: posix(uploads), RECOVERY_ATTEMPT_ID: 'attempt-1234', FAKE_BYPASS_OK: 'ok-group' } });

    expect(r.status).toBe(0);
    const insert = inserts();
    expect(insert).toHaveLength(1);
    expect(insert[0]).toContain("'attempt-1234'");
    expect(insert[0]).toContain("'database_and_documents'");
    expect(JSON.parse(fs.readFileSync(statusFile, 'utf8'))).toMatchObject({ outcome: 'success', attempt_id: 'attempt-1234', scope: 'database_and_documents' });
    expect(r.stdout).toContain('"event":"backup_scope"');
    expect(r.stdout).toContain('"scope":"database_and_documents"');
  });

  it('records unknown, not database_only, when a local installation has no documents directory to have covered', () => {
    // The three values are a contract between the records. A missing uploads directory on a local installation means nobody can say what the clinic's
    // documents were, and `database_only` would claim the backup was complete while excluding them.
    dumpCompletes();
    ageWritesCiphertext();
    remoteCompletes();
    nodeDefers();
    const r = run({ extraEnv: { CLINIC_UPLOAD_DIR: posix(path.join(tmp, 'missing-uploads')), FAKE_BYPASS_OK: 'ok-group' } });
    expect(r.status).toBe(0);
    expect(inserts()[0]).toContain("'unknown'");
    expect(r.stdout).toContain('"scope":"unknown"');
  });

  it('records a run stopped in the middle of the dump, and still cleans up after it', async () => {
    // #222: `docker compose stop` sends SIGTERM, and an EXIT trap does not run for a signal - so a run stopped in the middle left no row, no status
    // file and its work directory behind, which on the screen looks exactly like a run that never started.
    const scratch = path.join(tmp, 'scratch');
    fs.mkdirSync(scratch);
    dumpHangs();
    const { child, exited, killGroup } = spawnRun({ TMPDIR: posix(scratch) });
    try {
      await waitForCall(' -o ');
      child.kill('SIGTERM');
      expect(await exited).toBe(143);
      const insert = inserts();
      expect(insert).toHaveLength(1);
      expect(insert[0]).toContain("'failed'");
      expect(insert[0]).toContain("'stopped-by-signal'");
      expect(status().reason).toBe('stopped-by-signal');
      expect(fs.readdirSync(scratch)).toEqual([]);
    } finally {
      killGroup();
    }
  }, 20_000);

  it('handles a stop during a slow upload at once, not when the upload finishes', async () => {
    // The review finding this test exists for: backgrounding the dump alone left every later phase holding the signal - `pg_restore --list`, `age`,
    // one `rclone` per document - and those are the slow phases in production. Measured rather than asserted on the text: the fake upload sleeps 4 s,
    // and the record has to land long before it would have finished.
    const scratch = path.join(tmp, 'scratch');
    fs.mkdirSync(scratch);
    dumpCompletes();
    ageWritesCiphertext();
    remoteCompletes(4);
    nodeDefers();
    const { child, exited, killGroup } = spawnRun({ TMPDIR: posix(scratch) });
    try {
      await waitForCall('rclone copyto');
      const sent = Date.now();
      child.kill('SIGTERM');
      expect(await exited).toBe(143);
      expect(Date.now() - sent).toBeLessThan(2500);
      const insert = inserts();
      expect(insert).toHaveLength(1);
      expect(insert[0]).toContain("'stopped-by-signal'");
      expect(status().reason).toBe('stopped-by-signal');
      expect(fs.readdirSync(scratch)).toEqual([]);
    } finally {
      killGroup();
    }
  }, 20_000);

  it('records the documents it had mirrored when a stop lands mid-mirror', async () => {
    // The count is the one fact rewritten on every iteration, so it is the one that could be read empty or as 0 - which is why it is written to a
    // temporary name and renamed. Three documents, the second upload slow, and the stop lands during it: the row has to say one, not zero and not two.
    const scratch = path.join(tmp, 'scratch');
    fs.mkdirSync(scratch);
    const uploads = path.join(tmp, 'uploads');
    fs.mkdirSync(uploads);
    for (const name of ['scan-1.pdf', 'scan-2.pdf', 'scan-3.pdf']) fs.writeFileSync(path.join(uploads, name), 'x');
    dumpCompletes();
    ageWritesCiphertext();
    nodeDefers();
    fake('rclone', `echo "rclone $*" >> "$FAKE_LOG"
case "$*" in
  *"lsf -R --files-only"*) printf 'a.age\\nb.age\\nc.age\\n' ;;
  lsf*) : ;;
  copyto*)
    case "$*" in
      *"/files/"*) N=$(cat "$FAKE_DOCS" 2>/dev/null || echo 0); N=$((N + 1)); echo "$N" > "$FAKE_DOCS"; [ "$N" -ge 2 ] && sleep 4 ;;
    esac ;;
esac
exit 0`);
    const { child, exited, killGroup } = spawnRun({ TMPDIR: posix(scratch), CLINIC_UPLOAD_DIR: posix(uploads), FAKE_DOCS: posix(path.join(tmp, 'docs.count')) });
    try {
      await waitForCount('remote/files/', 2);
      child.kill('SIGTERM');
      expect(await exited).toBe(143);
      const insert = inserts();
      expect(insert).toHaveLength(1);
      expect(insert[0]).toContain("'stopped-by-signal'");
      expect(insert[0]).toMatch(/, 1, NULLIF\('',''\), 'database_and_documents'\) postgresql:/);
      expect(status().documents).toBe(1);
    } finally {
      killGroup();
    }
  }, 20_000);

  it('still writes the record when a second signal arrives while it is being written', async () => {
    // A stop is a SIGTERM, and the runtime sends another before SIGKILL. A handler that re-enters itself loses the record on the second one - so the
    // handler ignores both signals from the first one on, and the outcome no longer depends on the shell's trap re-entry rules (dash here, ash in the
    // image). The fake INSERT takes 1 s so the second signal genuinely lands inside the record.
    const scratch = path.join(tmp, 'scratch');
    fs.mkdirSync(scratch);
    fake('psql', `echo "psql $*" >> "$FAKE_LOG"
case "$*" in *rolbypassrls*) printf '%s\\n' "$FAKE_BYPASS_OK"; exit 0 ;; esac
case "$*" in *INSERT*) sleep 1; exit 0 ;; esac
# Same rule as the two above: the dump's output path is the argument after an argument that IS \`-o\`, never a substring of the joined arguments (#252).
OUT=""; PREV=""
for A in "$@"; do [ "$PREV" = "-o" ] && OUT="$A"; PREV="$A"; done
[ -n "$OUT" ] && sleep 60
exit 0`);
    const { child, exited, killGroup } = spawnRun({ TMPDIR: posix(scratch) });
    try {
      await waitForCall(' -o ');
      child.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 150));
      child.kill('SIGTERM');
      expect(await exited).toBe(143);
      expect(status().reason).toBe('stopped-by-signal');
      expect(inserts()).toHaveLength(1);
      expect(fs.readdirSync(scratch)).toEqual([]);
    } finally {
      killGroup();
    }
  }, 20_000);

  it('does not read a temp path containing -o as the dump flag (#252)', () => {
    // The record INSERT carries a temp path, and `mkdtempSync(..., 'backup-record-')` appends six random characters - when the first is `o` the path contains
    // `-o`, and a fake that pattern-matched `*-o*` against the joined arguments slept for the whole dump. That is a 1-in-62 hang that read as flakiness, so
    // the fake is driven directly here: an INSERT naming such a path must return at once.
    dumpHangs();
    const dir = fs.mkdtempSync(path.join(tmp, 'backup-record-o'));
    const started = Date.now();
    const result = spawnSync(path.join(tmp, 'bin', 'psql'), ['-c', `INSERT INTO backup_runs VALUES ('${path.join(dir, 'row')}')`], { timeout: 5000, encoding: 'utf8' });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it('runs retention after this run\'s hourly copy exists, and no longer behind the rest of the run', () => {
    const script = fs.readFileSync(SCRIPT, 'utf8');
    const at = (needle: string) => {
      const i = script.indexOf(needle);
      expect(i).toBeGreaterThan(-1);
      return i;
    };
    const hourly = at('upload-manifest-hourly');
    // #960: the prune is the count-and-cap decision in `retention.ts`, reached through the compiled CLI, not `rclone delete --min-age`. The property this
    // case holds is unchanged and is the reason it exists: the prune runs after this run's own copy is on the target, and before the daily copy and the
    // documents mirror, so a run that dies later has still left the target pruned rather than grown.
    const retention = at('recovery-prune.js --target');
    const daily = at('upload-dump-daily');
    const documents = at('upload-document');
    expect(retention).toBeGreaterThan(hourly);
    expect(retention).toBeLessThan(daily);
    expect(retention).toBeLessThan(documents);
  });
});
