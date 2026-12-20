import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * T071-01 (079 WP-05): the documents half of the backup is encrypted, and the target is scanned rather than trusted.
 *
 * `backup.sh` used to `rclone copy` the uploads directory to the target in the clear, beside an encrypted dump. On a clinic's own USB disk
 * that is patient scans and photos readable by anyone who picks it up, and it looks protected - worse than either alone. The script now
 * encrypts each file and then lists the target, failing when anything there is not `.age`.
 *
 * Run against stubs for every tool the script uses, so the assertions are about what it asked the tools to do, and the scan is exercised
 * with a plaintext file present.
 */
const SCRIPT = path.resolve(__dirname, '../../../deploy/backup/backup.sh');
const posix = (p: string): string => (process.platform === 'win32' ? p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`) : p);

let tmp: string;
let log: string;

const fake = (name: string, body: string) => fs.writeFileSync(path.join(tmp, 'bin', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-docs-'));
  fs.mkdirSync(path.join(tmp, 'bin'));
  fs.mkdirSync(path.join(tmp, 'uploads/images/rehearsal'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'uploads/images/rehearsal/photo.png'), 'rehearsal');
  fs.writeFileSync(path.join(tmp, 'uploads/report.pdf'), 'pdf');
  log = path.join(tmp, 'calls.log');
  fs.writeFileSync(log, '');
  // psql: the bypass check answers a verdict the script acts on - `ok-*` is the only shape it accepts, and a bare `t` is now a refusal with a
  // sentence, because `t` was three different problems in one word; the manifest session creates the dump marker the script insists on.
  fake(
    'psql',
    `echo "psql $*" >> "$FAKE_LOG"\ncase "$*" in *rolbypassrls*) printf 'ok-group\\n' ;; *) touch "$WORK/dump.ok" ;; esac\nexit 0`,
  );
  fake('pg_dump', 'exit 0');
  // The table of contents backup.sh reads: the integrity check, and the queue schema it refuses to ship a dump without (#279 part 2).
  fake('pg_restore', `printf '%s\\n' '5; 2615 16389 SCHEMA - pgboss postgres' '6; 1259 16390 TABLE pgboss queue postgres'`);
  // T071-02: `backup.sh` derives the connection string it records through with `node`, and the fake has to answer that one call - an empty
  // answer would look like "no database to record into" and the row would be skipped for the wrong reason.
  fake('node', `case "$*" in *connection_limit*) printf 'postgresql://clinic_bypass:pw@db.example:5432/clinic\\n' ;; esac\nexit 0`);
  // age: `-r RECIPIENT -o OUT IN` writes a marker; `-d -i KEY -o OUT IN` copies.
  // age's `-o` and `-i` take values, so the stub reads the flag it cares about instead of a fixed position.
  fake(
    'age',
    `echo "age $*" >> "$FAKE_LOG"\nout=""; last=""; prev=""\nfor a in "$@"; do [ "$prev" = "-o" ] && out="$a"; case "$a" in -*) ;; *) last="$a" ;; esac; prev="$a"; done\ncase " $* " in *" -d "*) cp "$last" "$out" ;; *) printf 'age-encryption.org/v1\n-> X25519 fake\n' > "$out" ;; esac\nexit 0`,
  );
  // rclone: copyto is recorded; `lsf -R --files-only` answers the target's contents from $FAKE_TARGET_FILES.
  fake(
    'rclone',
    `echo "rclone $*" >> "$FAKE_LOG"\ncase "$*" in
  *"lsf -R"*)
    if [ "\${FAKE_LSF_FAIL:-0}" = "1" ]; then
      echo "2026/12/17 15:00:00 ERROR : files: error listing: permission denied" >&2
      exit 6
    fi
    printf '%s' "$FAKE_TARGET_FILES" ;;
esac
exit 0`,
  );
  fs.writeFileSync(path.join(tmp, 'target-guard.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const run = (targetFiles: string, extra: Record<string, string> = {}) => {
  const bin = posix(path.join(tmp, 'bin'));
  const result = spawnSync('sh', [posix(SCRIPT)], {
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_LOG: posix(log),
      FAKE_TARGET_FILES: targetFiles,
      ...(extra ?? {}),
      DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:pw@db.example:5432/clinic?schema=public',
      BACKUP_AGE_RECIPIENT: 'age1fake',
      BACKUP_REMOTE: posix(path.join(tmp, 'remote')),
      STORAGE_DRIVER: 'local',
      CLINIC_UPLOAD_DIR: posix(path.join(tmp, 'uploads')),
      TARGET_GUARD: posix(path.join(tmp, 'target-guard.sh')),
    },
    encoding: 'utf8',
  });
  return { status: result.status, stderr: result.stderr, stdout: result.stdout, calls: fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) };
};

describe('the documents mirror is encrypted, and the target is scanned', () => {
  it('encrypts every document before uploading it, keeping its path', () => {
    const r = run('images/rehearsal/photo.png.age\nreport.pdf.age\n');
    expect(r.status).toBe(0);
    // The dump and the manifest are uploaded too; what matters here is the documents half.
    const uploads = r.calls
      .filter((c) => c.startsWith('rclone copyto'))
      .map((c) => c.split(' ').pop() as string)
      .filter((target) => target.includes('/files/'));
    expect(uploads).toHaveLength(2);
    for (const target of uploads) expect(target.endsWith('.age')).toBe(true);
    expect(uploads.some((t) => t.endsWith('files/images/rehearsal/photo.png.age'))).toBe(true);
    expect(uploads.some((t) => t.endsWith('files/report.pdf.age'))).toBe(true);
    // Every document went through age first: two uploads, two encryptions.
    expect(r.calls.filter((c) => c.startsWith('age -r')).length).toBeGreaterThanOrEqual(2);
    expect(r.stdout).toContain('2 documents encrypted');
  });

  it('records the successful run and still cleans up: the other half of the trap', () => {
    // T071-02 review: the cleanup and the record are asserted on the failure paths, and the trap is shared, so this is the success path through
    // the same trap - a run that succeeded has to leave a `success` row and no work directory behind.
    const scratch = path.join(tmp, 'scratch');
    fs.mkdirSync(scratch);
    const r = run('images/rehearsal/photo.png.age\nreport.pdf.age\n', { TMPDIR: posix(scratch) });
    expect(r.status).toBe(0);
    expect(fs.readdirSync(scratch)).toEqual([]);
    const insert = r.calls.filter((c) => c.includes('INSERT INTO backup_runs'));
    expect(insert).toHaveLength(1);
    expect(insert[0]).toContain("'success'");
    expect(insert[0]).toContain('NULLIF(\'\',\'\')');
  });

  it('fails the run when the target holds anything that is not encrypted, and names the file', () => {
    // What an older run of the old script would have left there: the plaintext mirror. An operator can only fix a target they can name the
    // file in, so the alert carries the paths - this is the upgrade path for every installation that already backed documents up.
    const r = run('images/rehearsal/photo.png.age\nimages/rehearsal/photo.png\n');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('"reason":"files-unencrypted"');
    expect(r.stderr).toContain('"count":1');
    expect(r.stderr).toContain('"files":["images/rehearsal/photo.png"]');
    // #211: this is the upgrade case - the plaintext file has its encrypted twin, so it is a leftover of the old mirror, the alert says so,
    // and it carries the one line that clears the target.
    expect(r.stderr).toContain('"legacy_mirror":1');
    expect(r.stderr).toContain('"remedy":"rclone delete --exclude=*.age $BACKUP_REMOTE/files/"');
    // T071-02: the row the clinic's screen reads carries the same reason and the same paths the alert named. `fail_files` has its own reason
    // variable, and without handing it over the alert said `files-unencrypted` while the screen said `unexpected-exit`.
    const insert = r.calls.filter((c) => c.includes('INSERT INTO backup_runs'));
    expect(insert).toHaveLength(1);
    expect(insert[0]).toContain("NULLIF('files-unencrypted','')");
    expect(insert[0]).toContain('photo.png');
  });

  it('does not call an unpaired plaintext document a mirror leftover (#211)', () => {
    // A plaintext file with no `.age` twin was not written by the old mirror, so the remedy that clears an upgraded target would delete a
    // document nobody has explained. It fails the run with the paths and no remedy, which is the case that needs a person.
    const r = run('images/rehearsal/photo.png.age\nreport.pdf\n');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('"reason":"files-unencrypted"');
    expect(r.stderr).toContain('"files":["report.pdf"]');
    expect(r.stderr).toContain('"legacy_mirror":0');
    expect(r.stderr).not.toContain('remedy');
  });

  it('records the reason a symlink stopped the run, not `unexpected-exit`', () => {
    // A document that is a link is refused, and the row the clinic reads must say so: `fail_files` carries its own reason, and before T071-02's
    // review it did not hand it to the record.
    fs.symlinkSync(path.join(tmp, 'uploads/report.pdf'), path.join(tmp, 'uploads/link.pdf'));
    const r = run('images/rehearsal/photo.png.age\n');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('"reason":"files-symlink"');
    const insert = r.calls.filter((c) => c.includes('INSERT INTO backup_runs'));
    expect(insert).toHaveLength(1);
    expect(insert[0]).toContain("NULLIF('files-symlink','')");
    expect(insert[0]).toContain('link.pdf');
  });

  it('records the reason a document that is not ciphertext stopped the run', () => {
    // `age` here writes something that is not an age file: the run refuses rather than calling a plaintext file `.age` on the target.
    fake('age', `echo "age $*" >> "$FAKE_LOG"\nout=""; prev=""\nfor a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done\nprintf 'not ciphertext' > "$out"\nexit 0`);
    const r = run('images/rehearsal/photo.png.age\n');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('"reason":"encrypt-document-not-age"');
    const insert = r.calls.filter((c) => c.includes('INSERT INTO backup_runs'));
    expect(insert).toHaveLength(1);
    expect(insert[0]).toContain("NULLIF('encrypt-document-not-age','')");
  });

  it('fails when the target cannot be listed, instead of passing a scan that saw nothing', () => {
    // The scan is the assertion that the documents target is encrypted. A listing that fails must not read as a clean target (#206).
    const r = run('images/rehearsal/photo.png.age\n', { FAKE_LSF_FAIL: '1' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('"reason":"files-unlistable"');
    expect(r.stderr).toContain('permission denied');
    expect(r.stderr).not.toContain('documents encrypted to');
  });

  it('counts past the ten it names, so a target full of leftovers is still one readable alert', () => {
    const leftovers = Array.from({ length: 13 }, (_v, i) => `leftover-${i}.pdf`).join('\n');
    const r = run(`images/rehearsal/photo.png.age\n${leftovers}\n`);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('"count":13');
    expect(r.stderr).toContain('"more":3');
    expect(r.stderr.match(/leftover-\d+\.pdf/g)).toHaveLength(10);
  });

  it('fails when the documents cannot be listed, instead of encrypting a shorter list and calling it a backup', () => {
    // The listing is written first and sorted in place, never piped: this script is `#!/bin/sh` with `set -eu` and no pipefail, so `find | sort`
    // would report sort's status, and a find that could not read a subdirectory would leave a shorter list, encrypt fewer documents, print
    // "N documents encrypted" and ping the heartbeat - a green backup missing patient documents.
    fake('find', 'exit 1');
    const r = run('images/rehearsal/photo.png.age\n');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('"reason":"documents-unlistable"');
    expect(r.stdout).not.toContain('documents encrypted to');
  });

  it('refuses a scratch file that is not age output, before it is uploaded', () => {
    // A source document already named `something.age` was mirrored by the old code as `files/something.age`, which the scan reads as
    // ciphertext. The bytes are checked where they are made instead, so nothing reaches the target looking encrypted and not being it.
    fake('age', `echo "age $*" >> "$FAKE_LOG"\nout=""; last=""; prev=""\nfor a in "$@"; do [ "$prev" = "-o" ] && out="$a"; case "$a" in -*) ;; *) last="$a" ;; esac; prev="$a"; done\ncase " $* " in *" -d "*) cp "$last" "$out" ;; *) printf 'not ciphertext at all\n' > "$out" ;; esac\nexit 0`);
    const r = run('images/rehearsal/photo.png.age\n');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('"reason":"encrypt-document-not-age"');
    expect(r.stderr).toContain('images/rehearsal/photo.png');
    expect(r.calls.some((c) => c.startsWith('rclone copyto') && c.includes('/files/'))).toBe(false);
  });

  it('refuses a symlinked document instead of following it or skipping it', () => {
    // A symlink under the uploads folder points at bytes that are not part of the document set. Following it puts a file from elsewhere in
    // the backup under a document's name; skipping it leaves a document out of a run that reports success. Neither is silent.
    fs.symlinkSync('/etc/hostname', path.join(tmp, 'uploads/linked.pdf'));
    const r = run('images/rehearsal/photo.png.age\n');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('"reason":"files-symlink"');
    expect(r.stderr).toContain('uploads/linked.pdf');
    expect(r.calls.some((c) => c.startsWith('rclone copyto') && c.includes('/files/'))).toBe(false);
  });

  it('and passes when the target holds only ciphertext', () => {
    const r = run('images/rehearsal/photo.png.age\nreport.pdf.age\n');
    expect(r.stderr).not.toContain('files-unencrypted');
  });
});

/**
 * The other half: a restore has to decrypt the documents tree, and it must refuse a target that holds plaintext - the same defect seen from
 * the restore side, where accepting one would put an unencrypted file back into a clinic's uploads and look like a successful restore.
 */
describe('restore-documents.sh decrypts the mirror and refuses plaintext', () => {
  const restore = path.resolve(__dirname, '../../../deploy/backup/restore-documents.sh');

  const setup = (files: Record<string, string>) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-docs-'));
    fs.mkdirSync(path.join(root, 'bin'));
    for (const [name, body] of Object.entries(files)) {
      const full = path.join(root, 'remote/files', name);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, body);
    }
    fs.writeFileSync(path.join(root, 'key.txt'), 'AGE-SECRET-KEY-fake\n');
    // rclone copy <src> <dst>; age -d -i KEY -o OUT IN copies the ciphertext through.
    fs.writeFileSync(path.join(root, 'bin/rclone'), '#!/bin/sh\nmkdir -p "$3" && cp -R "$2"/. "$3"/\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(
      path.join(root, 'bin/age'),
      '#!/bin/sh\nout=""; last=""; prev=""\nfor a in "$@"; do [ "$prev" = "-o" ] && out="$a"; case "$a" in -*) ;; *) last="$a" ;; esac; prev="$a"; done\ncp "$last" "$out"\nexit 0\n',
      { mode: 0o755 },
    );
    return root;
  };

  const runRestore = (root: string) =>
    spawnSync('sh', [posix(restore), posix(path.join(root, 'remote/files')), posix(path.join(root, 'key.txt')), posix(path.join(root, 'uploads'))], {
      env: { ...process.env, PATH: `${posix(path.join(root, 'bin'))}:${process.env.PATH}` },
      encoding: 'utf8',
    });

  it('writes each document back at its original path', () => {
    const root = setup({ 'images/rehearsal/photo.png.age': 'cipher', 'report.pdf.age': 'cipher' });
    const r = runRestore(root);
    expect(r.status).toBe(0);
    expect(fs.readFileSync(path.join(root, 'uploads/images/rehearsal/photo.png'), 'utf8')).toBe('cipher');
    expect(fs.readFileSync(path.join(root, 'uploads/report.pdf'), 'utf8')).toBe('cipher');
    expect(r.stdout).toContain('2 documents restored');
  });

  it('refuses a target that holds an unencrypted document', () => {
    const root = setup({ 'report.pdf.age': 'cipher', 'plain.txt': 'in the clear' });
    const r = runRestore(root);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('is not age-encrypted');
    expect(fs.existsSync(path.join(root, 'uploads/plain.txt'))).toBe(false);
  });
});
