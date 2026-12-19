import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * T038-01 (079 WP-05): the backup key is held off the clinic's machine, and a key that does not open the backups says so.
 *
 * Two properties, both about a failure that used to be silent:
 *
 *  - `deploy/local/start.sh --init` generated the age key pair into `deploy/secrets/` on the clinic's own disk. The private key is the
 *    only thing that opens the backups, so a copy on the machine is a copy on the disk the backups exist to survive. `--init` now
 *    refuses without `AGE_KEY_OUT` naming other media, and refuses a path on the same device as the installation, before it writes a
 *    single secret.
 *  - a wrong key used to exit through `set -e` on `age`'s message, which reads like a damaged backup. `check-key.sh` is the recovery
 *    step: it proves a key opens the newest dump, its manifest and a document, and names which of `key-wrong`, `target-empty`,
 *    `files-unencrypted` or `key-missing` it found.
 *
 * Every tool is a stub, so the assertions are about the arguments the scripts pass and the exit paths they take. No Docker, no real
 * `age`, and no second filesystem in this environment: the pass path of the device check and the image build are not exercised here.
 */
const START = path.resolve(__dirname, '../../../deploy/local/start.sh');
const CHECK_KEY = path.resolve(__dirname, '../../../deploy/backup/check-key.sh');
const posix = (p: string): string => (process.platform === 'win32' ? p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`) : p);

let tmp: string;
let bin: string;

const fake = (name: string, body: string) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });

const run = (script: string, args: string[], env: Record<string, string> = {}) =>
  spawnSync('sh', [posix(script), ...args.map(posix)], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${posix(bin)}:${process.env.PATH}`, ...env },
  });

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-keys-'));
  bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin);
  // age: `-d -i KEY [-o OUT] IN` decrypts only when the ciphertext's `#key:` marker names the key's `#id:`. The marker line is dropped,
  // so the plaintext starts at the payload (a dump fixture starts with the pg_dump magic).
  fake(
    'age',
    `out=""; key=""; last=""; prev=""
for a in "$@"; do
  [ "$prev" = "-o" ] && out="$a"
  [ "$prev" = "-i" ] && key="$a"
  case "$a" in -*) ;; *) last="$a" ;; esac
  prev="$a"
done
want=$(sed -n 's/^#id://p' "$key" | head -1)
have=$(sed -n 's/^#key://p' "$last" | head -1)
if [ "$want" != "$have" ]; then
  echo "age: error: no identity matched any of the recipients" >&2
  exit 1
fi
if [ -n "$out" ]; then sed '1d' "$last" > "$out"; else sed '1d' "$last"; fi
exit 0`,
  );
  // rclone against plain paths: `lsf` lists files (recursively with -R), `copyto` copies.
  fake(
    'rclone',
    `cmd="$1"; shift
case "$cmd" in
  lsf)
    rec=0; dirs=0; dir=""
    for a in "$@"; do
      case "$a" in
        -R) rec=1 ;;
        --dirs-only) dirs=1 ;;
        -*) ;;
        *) dir="$a" ;;
      esac
    done
    # A listing that cannot read its directory fails with rclone's own status, so "unreadable" and "empty" are not the same answer here either.
    # find's own status is captured before the pipeline, because a pipeline's status is its last command's and sort always succeeds.
    if [ "$dirs" = "1" ]; then
      LISTED="$(cd "$dir" && find . -mindepth 1 -maxdepth 1 -type d)" || exit 6
      printf '%s\\n' "$LISTED" | sed 's|^\\./||; s|$|/|' | sort
    elif [ "$rec" = "1" ]; then
      LISTED="$(cd "$dir" && find . -type f)" || exit 6
      printf '%s\\n' "$LISTED" | sed 's|^\\./||' | sort
    else
      LISTED="$(cd "$dir" && find . -maxdepth 1 -type f)" || exit 6
      printf '%s\\n' "$LISTED" | sed 's|^\\./||' | sort
    fi
    ;;
  copyto) cp "$1" "$2" ;;
esac
exit 0`,
  );
  // psql: `restore.sh` asks the target for its role and its relation count before it decrypts anything. An empty target as the owner role
  // is the only state the wrong-key path can reach.
  fake(
    'psql',
    `case "$*" in
  *current_user*) printf 'postgres\n' ;;
  *pg_class*) printf '0\n' ;;
esac
exit 0`,
  );
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** A target holding one hourly dump, its manifest and one document, all encrypted to `k1`. */
const makeTarget = (overrides: { dump?: string; manifest?: string; document?: string | null } = {}) => {
  const target = path.join(tmp, 'target');
  fs.mkdirSync(path.join(target, 'hourly'), { recursive: true });
  fs.mkdirSync(path.join(target, 'files/images'), { recursive: true });
  fs.writeFileSync(path.join(target, 'hourly/2026-12-17T01.00.00.dump.age'), overrides.dump ?? '#key:k1\nPGDMP-older-dump\n');
  fs.writeFileSync(path.join(target, 'hourly/2026-12-17T02.00.00.dump.age'), '#key:k1\nPGDMP-newest-dump\n');
  fs.writeFileSync(path.join(target, 'hourly/2026-12-17T02.00.00.manifest.json.age'), overrides.manifest ?? '#key:k1\n{"tables":3}\n');
  if (overrides.document !== null) {
    fs.writeFileSync(path.join(target, 'files/images/photo.png.age'), overrides.document ?? '#key:k1\nphoto-bytes\n');
  }
  return target;
};

const makeKey = (id: string, name = `${id}.key`) => {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, `#id:${id}\nAGE-SECRET-KEY-1${id.toUpperCase()}\n`, { mode: 0o600 });
  return file;
};

describe('start.sh --init keeps the private key off the machine', () => {
  /** A checkout with just enough in it for --init to reach its guards. */
  const makeRoot = () => {
    const root = path.join(tmp, 'clinic');
    fs.mkdirSync(path.join(root, 'deploy/secrets'), { recursive: true });
    fs.copyFileSync(path.resolve(__dirname, '../../../deploy/env.local.example'), path.join(root, 'deploy/env.local.example'));
    return root;
  };

  it('refuses to run without AGE_KEY_OUT, before writing any secret', () => {
    const root = makeRoot();
    const r = run(START, ['--init', 'clinic.local'], { CLINIC_ROOT: root });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('AGE_KEY_OUT is required');
    expect(fs.existsSync(path.join(root, 'deploy/.env'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'deploy/secrets/platform-master-key.json'))).toBe(false);
  });

  /** lsblk, answering what the test needs: PKNAME -> a disk name, RM -> 1 (removable), 0 (internal) or nothing (cannot tell). */
  const fakeLsblk = (rm: '1' | '0' | 'unknown') =>
    fake(
      'lsblk',
      rm === 'unknown'
        ? 'exit 0'
        : `case "$*" in
  *PKNAME*) printf 'sdb\\n' ;;
  *RM*) printf '${rm}\\n' ;;
esac
exit 0`,
    );

  it('refuses a key path on a filesystem the installation shares, even on removable media', () => {
    const root = makeRoot();
    fakeLsblk('1');
    const r = run(START, ['--init', 'clinic.local'], {
      CLINIC_ROOT: root,
      AGE_KEY_OUT: path.join(root, 'deploy/secrets/clinic-age.key'),
    });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('same filesystem as the installation');
    expect(fs.existsSync(path.join(root, 'deploy/.env'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'deploy/secrets/clinic-age.key'))).toBe(false);
  });

  it('refuses a key path on an internal disk, which is the case a filesystem comparison let through', () => {
    // The finding this closes: /home on its own partition of the same SSD is a different filesystem, so `df` said "somewhere else" while the
    // key sat on the machine's only disk. lsblk's RM=0 is the property that matters.
    const root = makeRoot();
    fs.mkdirSync(path.join(tmp, 'home', 'clinic'), { recursive: true });
    fakeLsblk('0');
    const r = run(START, ['--init', 'clinic.local'], {
      CLINIC_ROOT: root,
      AGE_KEY_OUT: path.join(tmp, 'home/clinic/clinic-age.key'),
    });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('not removable');
    expect(r.stderr).toContain('use a USB stick');
    expect(fs.existsSync(path.join(root, 'deploy/.env'))).toBe(false);
  });

  it('refuses when it cannot identify the disk, rather than guessing it is fine', () => {
    const root = makeRoot();
    fs.mkdirSync(path.join(tmp, 'home', 'clinic'), { recursive: true });
    fakeLsblk('unknown');
    const r = run(START, ['--init', 'clinic.local'], {
      CLINIC_ROOT: root,
      AGE_KEY_OUT: path.join(tmp, 'home/clinic/clinic-age.key'),
    });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('could not identify the disk behind it');
    expect(fs.existsSync(path.join(root, 'deploy/.env'))).toBe(false);
  });

  it('refuses to continue when this machine already holds a private key', () => {
    // The upgrade from the pre-T038-01 layout, and the day it matters: the surviving backups would be unreadable on replacement hardware
    // because the only key was on the disk that died. --init is the one moment somebody is looking at that file.
    const root = makeRoot();
    const leftover = path.join(root, 'deploy/secrets/clinic-age.key');
    fs.writeFileSync(leftover, 'AGE-SECRET-KEY-1LEFTOVER\n', { mode: 0o600 });
    fs.mkdirSync(path.join(tmp, 'media'), { recursive: true });
    const r = run(START, ['--init', 'clinic.local'], { CLINIC_ROOT: root, AGE_KEY_OUT: path.join(tmp, 'media/clinic-age.key') });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('clinic-age.key is a backup private key on this machine');
    expect(r.stderr).toContain("must not live on the disk the backups exist to survive");
    expect(fs.existsSync(path.join(root, 'deploy/.env'))).toBe(false);
  });

  it('refuses when df cannot name the filesystem, rather than comparing two empty strings', () => {
    const root = makeRoot();
    fakeLsblk('1');
    fake('df', 'exit 1');
    fs.mkdirSync(path.join(tmp, 'home', 'clinic'), { recursive: true });
    const r = run(START, ['--init', 'clinic.local'], {
      CLINIC_ROOT: root,
      AGE_KEY_OUT: path.join(tmp, 'home/clinic/clinic-age.key'),
    });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('cannot resolve to a filesystem');
    expect(fs.existsSync(path.join(root, 'deploy/.env'))).toBe(false);
  });

  it('refuses a destination folder that does not exist, naming it', () => {
    const root = makeRoot();
    const missing = path.join(tmp, 'not-plugged-in/clinic-age.key');
    const r = run(START, ['--init', 'clinic.local'], { CLINIC_ROOT: root, AGE_KEY_OUT: missing });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('does not exist');
    expect(r.stderr).toContain('not-plugged-in');
    expect(fs.existsSync(path.join(root, 'deploy/.env'))).toBe(false);
  });
});

describe('check-key.sh proves a key before a restore', () => {
  it('opens the newest dump, its manifest and a document with the right key', () => {
    const target = makeTarget();
    const r = run(CHECK_KEY, [makeKey('k1'), target]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('check-key: OK');
    expect(r.stdout).toContain('2026-12-17T02.00.00.dump.age');
    expect(r.stdout).toContain('1 document(s)');
  });

  it('names a wrong key as a wrong key, not a damaged backup', () => {
    const target = makeTarget();
    const r = run(CHECK_KEY, [makeKey('k2', 'other.key'), target]);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('key-wrong');
    expect(r.stderr).toContain('The backup is intact');
    expect(r.stderr).toContain('no matching recipient');
  });

  it('says the target is empty rather than blaming the key', () => {
    const target = path.join(tmp, 'empty-target');
    fs.mkdirSync(path.join(target, 'hourly'), { recursive: true });
    const r = run(CHECK_KEY, [makeKey('k1'), target]);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('target-empty');
    expect(r.stderr).not.toContain('key-wrong');
  });

  it('refuses a target that holds an unencrypted document', () => {
    const target = makeTarget();
    fs.writeFileSync(path.join(target, 'files/images/notes.txt'), 'plaintext');
    const r = run(CHECK_KEY, [makeKey('k1'), target]);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('files-unencrypted');
    expect(r.stderr).toContain('1 file(s)');
  });

  it('refuses a target whose dump has no manifest, instead of claiming one', () => {
    // The OK line names the manifest, so it must have opened one. backup.sh writes a manifest beside every dump; its absence is a defect in
    // the target, and an operator will quote that line back on the worst day.
    const target = makeTarget();
    fs.rmSync(path.join(target, 'hourly/2026-12-17T02.00.00.manifest.json.age'));
    const r = run(CHECK_KEY, [makeKey('k1'), target]);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('manifest-missing');
    expect(r.stdout).not.toContain('OK');
  });

  it('refuses a documents directory it cannot read, instead of counting it as empty', () => {
    // The real case: the image runs as uid 1000 and a `files/` written by a root-run copy is unlistable while the dump still reads. Reporting
    // OK with 0 documents there is a failure and an absence reading the same (#206).
    const target = makeTarget();
    fs.chmodSync(path.join(target, 'files'), 0o000);
    const r = run(CHECK_KEY, [makeKey('k1'), target]);
    fs.chmodSync(path.join(target, 'files'), 0o755);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('target-unreadable');
    expect(r.stdout).not.toContain('OK');
  });

  it('refuses when the parent directory cannot be listed either, instead of reading that as "no documents"', () => {
    // Two consecutive listing failures is a stick pulled out mid-check, which is exactly when this runs. `grep -q` over an empty stream is
    // false, so the earlier version read "the parent is unlistable" as "there is no files/ directory" and reported OK (#206, again).
    const target = makeTarget();
    fs.chmodSync(path.join(target, 'files'), 0o000);
    // 0111: traversal still works, so hourly/ lists - listing the parent itself does not. That is the state the reviewer reproduced.
    fs.chmodSync(target, 0o111);
    const r = run(CHECK_KEY, [makeKey('k1'), target]);
    fs.chmodSync(target, 0o755);
    fs.chmodSync(path.join(target, 'files'), 0o755);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('target-unreadable');
    expect(r.stderr).toContain('cannot be read at all');
    expect(r.stdout).not.toContain('OK');
  });

  it('says the hourly directory could not be read rather than that it is empty', () => {
    const target = makeTarget();
    fs.chmodSync(path.join(target, 'hourly'), 0o000);
    const r = run(CHECK_KEY, [makeKey('k1'), target]);
    fs.chmodSync(path.join(target, 'hourly'), 0o755);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('target-unreadable');
    expect(r.stderr).not.toContain('target-empty');
  });

  it('still passes a target that has never had a documents directory', () => {
    const target = makeTarget({ document: null });
    fs.rmSync(path.join(target, 'files'), { recursive: true, force: true });
    const r = run(CHECK_KEY, [makeKey('k1'), target]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('0 document(s)');
  });

  it('refuses a manifest that is not JSON', () => {
    const target = makeTarget({ manifest: '#key:k1\nnot json at all\n' });
    const r = run(CHECK_KEY, [makeKey('k1'), target]);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('manifest-unreadable');
  });

  it('names a missing key file instead of failing somewhere inside age', () => {
    const target = makeTarget();
    const r = run(CHECK_KEY, [path.join(tmp, 'not-here.key'), target]);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('key-missing');
    expect(r.stderr).toContain('not-here.key');
  });

  it('checks a target with no documents and says so', () => {
    const target = makeTarget({ document: null });
    const r = run(CHECK_KEY, [makeKey('k1'), target]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('0 document(s)');
  });
});

describe('restore.sh names a wrong key instead of a damaged backup', () => {
  const RESTORE = path.resolve(__dirname, '../../../deploy/backup/restore.sh');

  it('names the reference it could not fetch, instead of exiting on the tool\'s own message', () => {
    // A remote that cannot be read used to exit through `set -e` with rclone's line and no reference in it. The failure has to name its
    // subject (#206), and it must not reach the arming step: nothing was restored.
    fake('rclone', 'echo "2026/12/17 15:00:00 ERROR : : error reading source root directory: directory not found" >&2\nexit 3');
    const r = run(RESTORE, ['r2:clinic-backups/hourly/20261217T020000Z.dump.age', '--key', makeKey('k1'), '--target',
      'postgres://owner:pw@db.example:5432/restored', '--operator', 'Dr. Sami', '--reason', 'disk failure'], {
      DB_APP_PASSWORD: 'app-pw',
      DB_BYPASS_PASSWORD: 'bypass-pw',
      // 079 (#270): a restore rebuilds app_session_store too, so its password is as required as the other two.
      DB_STORE_PASSWORD: 'store-pw',
    });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('could not fetch r2:clinic-backups/hourly/20261217T020000Z.dump.age');
    expect(r.stderr).toContain('directory not found');
  });

  it('refuses with the key named, before it touches the database', () => {
    const target = makeTarget();
    const dump = path.join(target, 'hourly/2026-12-17T02.00.00.dump.age');
    const r = run(RESTORE, [dump, '--key', makeKey('k2', 'wrong.key'), '--target', 'postgres://owner:pw@db.example:5432/restored',
      '--operator', 'Dr. Sami', '--reason', 'disk failure'], {
      DB_APP_PASSWORD: 'app-pw',
      DB_BYPASS_PASSWORD: 'bypass-pw',
      // 079 (#270): a restore rebuilds app_session_store too, so its password is as required as the other two.
      DB_STORE_PASSWORD: 'store-pw',
    });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('wrong.key');
    expect(r.stderr).toContain('The backup is intact');
    expect(r.stderr).toContain('no identity matched');
    expect(r.stderr).not.toContain('pg_restore');
    expect(r.stdout).not.toContain('pg_restore into');
  });
});
