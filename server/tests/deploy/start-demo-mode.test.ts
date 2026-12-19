import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import os from 'os';

/**
 * 079 (WP-06): the demo installation - the same stack with no backups.
 *
 * The Windows installer's first milestone has to put a working clinic on a machine that has no USB stick for the backup key and no second disk
 * for the backup target, and the clinic installation refuses both by design (T038-01, T071-01). `--demo` is the third answer: the stack, the
 * HTTPS, the clinic and its Owner, and no backups - said in its output, and never mistakable for a clinic installation.
 *
 * Three properties are asserted, each by running the script rather than by grepping it:
 *
 *  - `--demo --init` needs neither `AGE_KEY_OUT` nor `BACKUP_TARGET_DIR`, generates no key, and leaves both of those empty in `deploy/.env`;
 *  - it starts the application services and not the backup service, and it does not add the backup-media override (`compose.local.yaml` binds
 *    `BACKUP_TARGET_DIR` with `:?`, which would refuse the whole stack for a service the demo does not run);
 *  - it is still an installation: a second run continues it, `--demo` on a clinic installation is refused, and the services it starts stay in
 *    step with the base compose file.
 *
 * No Docker and no Windows here: `docker` is a stub that records its arguments, which is the same shape the edge-mode suite uses.
 */

const repoRoot = path.resolve(__dirname, '../../..');

const fakeTree = (docker: { failWhen?: string; recipient?: string; preamble?: string } = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-demo-'));
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(path.join(root, 'deploy/local'), { recursive: true });
  fs.copyFileSync(path.join(repoRoot, 'deploy/local/start.sh'), path.join(root, 'deploy/local/start.sh'));
  fs.copyFileSync(path.join(repoRoot, 'deploy/env.local.example'), path.join(root, 'deploy/env.local.example'));
  fs.copyFileSync(path.join(repoRoot, 'deploy/compose.yaml'), path.join(root, 'deploy/compose.yaml'));
  fs.copyFileSync(path.join(repoRoot, 'deploy/compose.local.yaml'), path.join(root, 'deploy/compose.local.yaml'));
  // Step 5 of the run is the trust store, and step 6 proves the certificate from inside the web container: both are stubbed, because this
  // suite is about which installation the script builds, not about Caddy.
  fs.writeFileSync(path.join(root, 'deploy/local/trust-root.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.mkdirSync(path.join(root, 'deploy/backup'), { recursive: true });
  fs.writeFileSync(path.join(root, 'deploy/backup/target-guard.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const hosts = path.join(root, 'hosts');
  fs.writeFileSync(hosts, '127.0.0.1 clinic.local\n');
  // The clinic path needs the two media and the device answers `--init` asks for; the demo path never reaches them.
  const keyMedia = path.join(root, 'key-media');
  const backupDisk = path.join(root, 'backup-disk');
  fs.mkdirSync(keyMedia, { recursive: true });
  fs.mkdirSync(backupDisk, { recursive: true });
  fs.writeFileSync(
    path.join(bin, 'df'),
    `#!/bin/sh\ncase "$*" in *key-media*) printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n/dev/sdb1 1000 0 1000 0%% /media/key\\n' ;; *) printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n/dev/sda1 1000 0 1000 0%% /\\n' ;; esac\nexit 0\n`,
    { mode: 0o755 },
  );
  fs.writeFileSync(path.join(bin, 'lsblk'), `#!/bin/sh\ncase "$*" in *PKNAME*) printf 'sdb\\n' ;; *RM*) printf '1\\n' ;; esac\nexit 0\n`, { mode: 0o755 });
  const log = path.join(root, 'docker.log');
  const dataRoot = path.join(root, 'docker-data');
  fs.mkdirSync(dataRoot, { recursive: true });
  // `age-keygen` answers with a recipient because the clinic path needs one; the demo path must never call it, which the log proves.
  //
  // Two knobs, both for the existing-key branch: `failWhen` makes the container fail the way a missing image does - non-zero, no output - and
  // `preamble` puts a line in front of the recipient so that taking the last line is tested rather than assumed.
  const recipient = docker.recipient ?? 'age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p';
  const failure = docker.failWhen ? `case "$*" in *"${docker.failWhen}"*) exit 7 ;; esac\n` : '';
  const preamble = docker.preamble ? `printf '%s\\n' '${docker.preamble}'\n` : '';
  fs.writeFileSync(
    path.join(bin, 'docker'),
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\n${failure}case "$*" in *"info --format"*) printf '%s\\n' '${dataRoot}' ;; *age-keygen*) ${preamble}printf '%s\\n' '${recipient}' ;; esac\nexit 0\n`,
    { mode: 0o755 },
  );
  const run = (args: string[], extraEnv: Record<string, string> = {}) => {
    const result = spawnSync('sh', [path.join(root, 'deploy/local/start.sh'), ...args], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, CLINIC_ROOT: root, CLINIC_HOSTS_FILE: hosts, ...extraEnv },
    });
    const dockerCalls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
    return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', dockerCalls };
  };
  const env = () => {
    const file = path.join(root, 'deploy/.env');
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const value = (key: string) => (text.match(new RegExp(`^${key}=(.*)$`, 'm')) ?? [])[1];
    return { file, text, value };
  };
  return { root, run, env, keyMedia, backupDisk };
};

/** Every service in `deploy/compose.yaml` that has no profile - the ones a plain `up` starts. */
const baseServices = (): string[] => {
  const text = fs.readFileSync(path.join(repoRoot, 'deploy/compose.yaml'), 'utf8');
  const start = text.indexOf('\nservices:');
  const end = text.indexOf('\nvolumes:');
  const block = text.slice(start, end === -1 ? undefined : end);
  const services: string[] = [];
  let current: string | null = null;
  for (const line of block.split('\n')) {
    const name = /^ {2}([a-z0-9_-]+):\s*$/.exec(line);
    if (name) {
      current = name[1];
      services.push(current);
      continue;
    }
    if (current && /^ {4}profiles:/.test(line)) services.splice(services.lastIndexOf(current), 1);
  }
  return services;
};

describe('a demo installation needs no backup key and no backup disk', () => {
  it('creates an installation with --demo --init and no AGE_KEY_OUT or BACKUP_TARGET_DIR at all', () => {
    const tree = fakeTree();
    const run = tree.run(['--demo', '--init']);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    const env = tree.env();
    expect(fs.existsSync(env.file)).toBe(true);
    for (const line of env.text.split('\n').filter((l) => /^[A-Z0-9_]+=/.test(l))) expect(line).not.toContain('GENERATE_ME');
    // The two things a clinic installation cannot be without are empty here, on purpose, and the run says so.
    expect(env.value('BACKUP_AGE_RECIPIENT')).toBe('');
    expect(env.value('BACKUP_TARGET_DIR')).toBe('');
    expect(run.stdout).toContain('demo installation: no backup key and no backup disk');
    expect(run.stdout).toContain('This is a DEMO installation: no backups');
  });

  it('writes the secrets and stops when asked for --init-only, with no Docker on the machine at all', () => {
    // 079 WP-06: the native Windows installation generates the same secrets from the same example and has no stack to continue into. This is
    // the case that lets it call this script instead of writing a second copy of the placeholder list - and it must not touch Docker, because
    // on the machine it exists for there is none.
    const tree = fakeTree();
    const run = tree.run(['--demo', '--init', '--init-only']);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('--init-only');
    expect(run.dockerCalls).toEqual([]);
    const env = tree.env();
    expect(fs.existsSync(env.file)).toBe(true);
    for (const line of env.text.split('\n').filter((l) => /^[A-Z0-9_]+=/.test(l))) expect(line).not.toContain('GENERATE_ME');
    expect(env.value('INSTALLATION_ID')).toMatch(/^clinic-[0-9a-f]{8}$/);
    // The master key, which the API refuses to start without, is written beside it.
    expect(fs.existsSync(path.join(tree.root, 'deploy/secrets/platform-master-key.json'))).toBe(true);
    // And it is a flag about the secrets, not a second way to skip them: without --init it refuses.
    const bare = tree.run(['--init-only']);
    expect(bare.status).toBe(1);
    expect(bare.stderr).toContain('it means nothing without --init');
  });

  it('writes the secrets where the caller says, so an installation can keep them outside a checkout', () => {
    // 079 WP-06: the native Windows installation keeps its .env in `C:\ProgramData\Kelancare\Configuration` and its master key in `...\Secrets`,
    // because that is the tree §7.5 names and the tree the ACLs protect. Copying the file there afterwards would leave two files, two permissions
    // and one of them wrong, so the location is a parameter of the writer rather than a step after it.
    const tree = fakeTree();
    const configDir = path.join(tree.root, 'configuration');
    const secretsDir = path.join(tree.root, 'secrets-dir');
    fs.mkdirSync(configDir, { recursive: true });
    fs.mkdirSync(secretsDir, { recursive: true });
    const envFile = path.join(configDir, '.env');
    const keyFile = path.join(secretsDir, 'platform-master-key.json');
    const run = tree.run(['--demo', '--init', '--init-only'], { CLINIC_ENV_FILE: envFile, CLINIC_MASTER_KEY_FILE: keyFile });
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(fs.existsSync(envFile)).toBe(true);
    expect(fs.existsSync(keyFile)).toBe(true);
    // And nothing landed in the checkout: a second copy is the thing this replaces.
    expect(fs.existsSync(path.join(tree.root, 'deploy/.env'))).toBe(false);
    expect(fs.existsSync(path.join(tree.root, 'deploy/secrets/platform-master-key.json'))).toBe(false);
  });

  it('generates no key: the backup image is never asked for a recipient', () => {
    const tree = fakeTree();
    const run = tree.run(['--demo', '--init']);
    expect(run.status).toBe(0);
    expect(run.dockerCalls.filter((call) => call.includes('age-keygen'))).toEqual([]);
    // The clinic path does ask, so an assertion about an absence here is about the flag and not about a broken fixture.
    const clinic = fakeTree();
    const refused = clinic.run(['--init']);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('AGE_KEY_OUT is required');
  });

  it('starts the application and not the backup service, without the backup-media override', () => {
    const tree = fakeTree();
    const run = tree.run(['--demo', '--init']);
    expect(run.status).toBe(0);
    const up = run.dockerCalls.filter((call) => call.includes(' up '));
    expect(up).toHaveLength(1);
    expect(up[0]).toContain('-f deploy/compose.yaml');
    expect(up[0]).not.toContain('compose.local.yaml');
    expect(up[0]).toContain('--profile local-services');
    expect(up[0].endsWith('up -d migrate api web')).toBe(true);
    // Nothing else in the run reaches for the backup override or the backup service either.
    expect(run.dockerCalls.filter((call) => call.includes('compose.local.yaml'))).toEqual([]);
    expect(run.stdout).toContain('3/6  no backup target');
  });

  it('builds the images from this checkout before starting them, because that is what makes a second run the update', () => {
    // `up -d` builds an image that does not exist and keeps one that does. Every document says an update is "run this again", so without a
    // build the run would restart the previous release's images and report success.
    const tree = fakeTree();
    const run = tree.run(['--demo', '--init']);
    expect(run.status).toBe(0);
    const build = run.dockerCalls.filter((call) => call.includes(' build '));
    const up = run.dockerCalls.filter((call) => call.includes(' up '));
    expect(build).toHaveLength(1);
    expect(up).toHaveLength(1);
    expect(run.dockerCalls.indexOf(build[0])).toBeLessThan(run.dockerCalls.indexOf(up[0]));
    // What it builds is what it runs: the api image is the one `migrate` uses too, and the backup service is not part of a demo.
    expect(build[0].endsWith('build api web')).toBe(true);
  });

  it('starts every service the base file has, apart from the backup service and the profiled ones', () => {
    // The demo names its services instead of `up -d`, because naming nothing would start `backup` with no key and no target. That list has to
    // stay in step with the base file: a service added there and not here would be silently absent from every demo installation.
    const named = ['migrate', 'api', 'web'];
    const expected = baseServices().filter((service) => service !== 'backup');
    expect(expected.sort()).toEqual([...named].sort());
    // And the list the script actually passes is the same one.
    const tree = fakeTree();
    const run = tree.run(['--demo', '--init']);
    expect(run.status).toBe(0);
    const up = run.dockerCalls.find((call) => call.includes(' up ')) ?? '';
    for (const service of expected) expect(up).toContain(` ${service}`);
  });
});

describe('a demo installation is still an installation', () => {
  it('continues on a second run instead of creating a second one', () => {
    const tree = fakeTree();
    expect(tree.run(['--demo', '--init']).status).toBe(0);
    const first = tree.env().text;
    const second = tree.run(['--demo']);
    expect(second.stderr).toBe('');
    expect(second.status).toBe(0);
    // The file is the installation: the same secrets, not regenerated, and --init is not what the second run does.
    expect(tree.env().text).toBe(first);
    expect(second.stdout).not.toContain('created from deploy/env.local.example');
    expect(second.stdout).toContain('6/6');
  });

  it('appends to an existing deploy/.env and never rewrites its first line', () => {
    // The question this answers: a run that writes to the file (EDGE_MODE, INSTALLATION_ID) must not be able to lose a line of it - the e2e
    // suite's marker sits on line 1 of the files it writes, and a run that dropped it would make that file unidentifiable.
    const tree = fakeTree();
    const envFile = path.join(tree.root, 'deploy/.env');
    fs.writeFileSync(envFile, '# a first line that must survive\nCLIENT_URL=https://clinic.local\nBACKUP_TARGET_DIR=\n');
    const run = tree.run(['--demo']);
    expect(run.status).toBe(0);
    const text = fs.readFileSync(envFile, 'utf8');
    expect(text.split('\n')[0]).toBe('# a first line that must survive');
    // and it did write: the two keys it owns are there.
    expect(text).toContain('EDGE_MODE=local');
    expect(text).toMatch(/^INSTALLATION_ID=clinic-/m);
  });

  it('refuses to create one over an installation that exists', () => {
    const tree = fakeTree();
    expect(tree.run(['--demo', '--init']).status).toBe(0);
    const again = tree.run(['--demo', '--init']);
    expect(again.status).toBe(1);
    expect(again.stderr).toContain('already exists');
  });

  it('refuses --demo on an installation that holds a backup key', () => {
    // A clinic installation told it is a demo would leave its backups unmounted and its key unused, and the backups are the reason the key
    // exists. Refused, with the command that is right for it.
    const tree = fakeTree();
    expect(tree.run(['--demo', '--init']).status).toBe(0);
    const file = tree.env().file;
    fs.writeFileSync(
      file,
      fs.readFileSync(file, 'utf8').replace(/^BACKUP_AGE_RECIPIENT=.*$/m, 'BACKUP_AGE_RECIPIENT=age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p'),
    );
    // Only this run's Docker calls: the first run started the stack, and the question is whether the refused one touches it.
    fs.writeFileSync(path.join(tree.root, 'docker.log'), '');
    const run = tree.run(['--demo']);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('this is a clinic installation, not a demo');
    expect(run.dockerCalls).toEqual([]);
  });

  it('says on every run what it is not, so a demo cannot be mistaken for a clinic', () => {
    const tree = fakeTree();
    tree.run(['--demo', '--init']);
    const second = tree.run(['--demo']);
    expect(second.stdout).toContain('no backup target');
    expect(second.stdout).toContain('This is a DEMO installation');
    expect(second.stdout).toContain('deploy/local/start.sh --init');
  });
});

/**
 * The Windows half of the trust step, which is what makes the installer's flow possible at all.
 *
 * `trust-root.sh` installs nothing on Windows - `certutil` does, elevated, and the installer runs it. What the script has to do there is the
 * question the next `start.sh` run asks: is this root in the machine's store? Before this, the script refused on Windows unconditionally, so
 * `start.sh` could never reach its last step (the proof that HTTPS answers) and the run sheet's "run it again and do the verification" was an
 * instruction the script could not follow.
 */
describe('on Windows, the trust step reports the store instead of refusing', () => {
  const script = path.join(repoRoot, 'deploy/local/trust-root.sh');
  const THUMB = 'aabbccddeeff00112233445566778899aabbccdd';

  const tree = (stored: boolean) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-trust-'));
    const bin = path.join(root, 'bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'uname'), '#!/bin/sh\necho MINGW64_NT-10.0\n', { mode: 0o755 });
    // `compose ps` answers with the running web service, and `compose cp` writes the file it is told to write.
    fs.writeFileSync(
      path.join(bin, 'docker'),
      `#!/bin/sh\ncase "$*" in *" ps "*) echo web ;; *" cp "*) for last in "$@"; do :; done; : > "$last" ;; esac\nexit 0\n`,
      { mode: 0o755 },
    );
    fs.writeFileSync(
      path.join(bin, 'openssl'),
      `#!/bin/sh\ncase "$*" in *-sha1*) echo "SHA1 Fingerprint=AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD" ;; *) echo "SHA256 Fingerprint=00:11" ;; esac\n`,
      { mode: 0o755 },
    );
    fs.writeFileSync(
      path.join(bin, 'certutil'),
      stored
        ? `#!/bin/sh\necho "Root \\"Trusted Root Certification Authorities\\""\necho "================ Certificate 0 ================"\necho "Cert Hash(sha1): ${THUMB}"\n`
        : `#!/bin/sh\necho "Root \\"Trusted Root Certification Authorities\\""\necho "================ Certificate 0 ================"\necho "Cert Hash(sha1): 1122334455667788990011223344556677889900"\n`,
      { mode: 0o755 },
    );
    return { root, bin };
  };

  const run = (stored: boolean) => {
    const { root, bin } = tree(stored);
    const result = spawnSync('sh', [script], {
      encoding: 'utf8',
      cwd: root,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, CADDY_COMPOSE_FILE: path.join(root, 'deploy/compose.yaml'), CADDY_ENV_FILE: path.join(root, 'deploy/.env') },
    });
    return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
  };

  it('says already trusted when the Root store holds the root, so start.sh can continue to its last step', () => {
    const result = run(true);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('already trusted');
    expect(result.stdout).toContain(THUMB);
  });

  it('names the two certutil commands and the file to run them on when it does not', () => {
    const result = run(false);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('NOT in this machine');
    const adds = result.stderr.split('\n').filter((line) => line.includes('certutil -addstore -f Root'));
    expect(adds).toHaveLength(2);
    expect(adds[0]).toContain('clinic-local-ca.crt');
  });
});

describe('--clinic is a mode the script knows, because a caller will name it', () => {
  // The installer passes `--clinic` for a clinic installation. Before this, the argument loop broke on a flag it did not know and the flag was
  // then read as the clinic's name: `--init` never ran, deploy/.env was never created, and the failure read as a name that does not resolve.

  it('accepts --clinic --init as the installation with backups', () => {
    const tree = fakeTree();
    const run = tree.run(['--clinic', '--init', 'clinic.local'], {
      AGE_KEY_OUT: path.join(tree.keyMedia, 'clinic-age.key'),
      BACKUP_TARGET_DIR: tree.backupDisk,
    });
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    // It really was --init: the secrets are generated and the backup key was asked for.
    expect(tree.env().value('BACKUP_AGE_RECIPIENT')).toMatch(/^age1/);
    expect(run.dockerCalls.some((call) => call.includes('age-keygen'))).toBe(true);
    // And it is the clinic installation: the backup-media override, the backup image, every service.
    expect(run.dockerCalls.some((call) => call.includes('compose.local.yaml') && call.includes(' up -d'))).toBe(true);
    expect(run.dockerCalls.some((call) => call.endsWith('build api web backup'))).toBe(true);
  });

  it('reaches --init rather than reading the flag as the clinic name', () => {
    // The reproduction: with no AGE_KEY_OUT, --init has to be the thing that refuses.
    const tree = fakeTree();
    const run = tree.run(['--clinic', '--init', 'clinic.local']);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('AGE_KEY_OUT is required');
    expect(run.stderr).not.toContain('does not resolve');
  });

  it('refuses --clinic --demo instead of choosing one of them', () => {
    const tree = fakeTree();
    const run = tree.run(['--clinic', '--demo', '--init']);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('two different installations');
    expect(run.dockerCalls).toEqual([]);
  });

  it('refuses a flag it does not know, instead of reading it as the name', () => {
    const tree = fakeTree();
    const run = tree.run(['--nonsense']);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('is not a flag this script knows');
  });
});

describe('a failed container is not a recipient, and a path is not an escape sequence', () => {
  // The reviewer's two findings on 19 December 2026, both of the same shape: a step claiming a state it had not established. `tail` exits 0 on
  // an empty stream, so `RECIPIENT="$(docker ... | tail -1)" || die` never fired; and `awk -v` processes escapes, so a Windows path was
  // rewritten on its way into the file and the read-back then accused the write.

  const EXISTING = 'AGE-SECRET-KEY-1QQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQ';

  const withExistingKey = (tree: ReturnType<typeof fakeTree>) => {
    const key = path.join(tree.keyMedia, 'clinic-age.key');
    fs.writeFileSync(key, EXISTING + '\n');
    return key;
  };

  it('stops when the backup image cannot read an existing key, instead of recording an empty recipient', () => {
    const tree = fakeTree({ failWhen: 'age-keygen' });
    const key = withExistingKey(tree);
    const run = tree.run(['--clinic', '--init', 'clinic.local'], { AGE_KEY_OUT: key, BACKUP_TARGET_DIR: tree.backupDisk });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain('could not read the recipient of the existing key');
    // The sentence that made the bug invisible: the run said it was using a key it had never read.
    expect(run.stdout).not.toContain('using the key already at');
    // And nothing claimed the recipient: the example's line is empty, and no rewrite put an empty value there.
    expect(tree.env().value('BACKUP_AGE_RECIPIENT') ?? '').toBe('');
    // A key that exists is never deleted because a container failed: it is the only thing that opens the backups on the media.
    expect(fs.readFileSync(key, 'utf8')).toContain(EXISTING);
  });

  it('takes the recipient from the last line the container printed', () => {
    const tree = fakeTree({ preamble: 'progress: reading the key' });
    const key = withExistingKey(tree);
    const run = tree.run(['--clinic', '--init', 'clinic.local'], { AGE_KEY_OUT: key, BACKUP_TARGET_DIR: tree.backupDisk });
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('using the key already at');
    expect(tree.env().value('BACKUP_AGE_RECIPIENT')).toMatch(/^age1/);
  });

  it('refuses an existing key that yields something that is not a recipient, and keeps the key', () => {
    const tree = fakeTree({ recipient: 'error: no such file' });
    const key = withExistingKey(tree);
    const run = tree.run(['--clinic', '--init', 'clinic.local'], { AGE_KEY_OUT: key, BACKUP_TARGET_DIR: tree.backupDisk });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('did not yield an age recipient');
    expect(fs.readFileSync(key, 'utf8')).toContain(EXISTING);
    expect(tree.env().value('BACKUP_AGE_RECIPIENT') ?? '').toBe('');
  });

  it('writes a value byte for byte, whatever a shell or awk would do with it', () => {
    // The helper exists for paths, and a path is where `-v` and a replacement string both go wrong. Run on the function itself, so this is the
    // awk that writes the file rather than a grep for the awk that should.
    const script = fs.readFileSync(path.join(repoRoot, 'deploy/local/start.sh'), 'utf8');
    const start = script.indexOf('set_env_value() {');
    expect(start).toBeGreaterThan(-1);
    const end = script.indexOf('\n}\n', start) + 3;
    const definition = script.slice(start, end);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-env-'));
    const envFile = path.join(dir, '.env');
    const original = 'A=1\nBACKUP_TARGET_DIR=\nB=2\n';
    const write = (value: string) => {
      fs.writeFileSync(envFile, original);
      const result = spawnSync(
        'sh',
        ['-c', `set -eu\ndie() { printf 'error: %s\\n' "$*" >&2; exit 1; }\nENV_FILE="$1"\n${definition}\nset_env_value BACKUP_TARGET_DIR "$2"`, 'sh', envFile, value],
        { encoding: 'utf8' },
      );
      return { status: result.status, stderr: result.stderr ?? '', text: fs.readFileSync(envFile, 'utf8') };
    };
    for (const value of ['D:\\clinic-backup', '\\\\nas\\share\\kelancare', 'D:/clinic backup & more|x', 'D:\\tab\\there']) {
      const result = write(value);
      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
      expect(result.text).toBe('A=1\nBACKUP_TARGET_DIR=' + value + '\nB=2\n');
    }
    // A value that would add a line to a file a shell sources is refused, and the file is left as it was rather than half-rewritten.
    const refused = write('first line\nsecond line');
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('spans more than one line');
    expect(refused.text).toBe(original);
    // A key the file does not have is appended, which is the one case that adds exactly one line.
    fs.writeFileSync(envFile, original);
    const appended = spawnSync(
      'sh',
      ['-c', `set -eu\ndie() { printf 'error: %s\\n' "$*" >&2; exit 1; }\nENV_FILE="$1"\n${definition}\nset_env_value INSTALLATION_ID clinic-0123abcd`, 'sh', envFile],
      { encoding: 'utf8' },
    );
    expect(appended.status).toBe(0);
    expect(fs.readFileSync(envFile, 'utf8')).toBe(original + 'INSTALLATION_ID=clinic-0123abcd\n');
  });
});
