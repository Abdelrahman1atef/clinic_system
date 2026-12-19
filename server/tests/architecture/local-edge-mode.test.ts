import fs from 'fs';
import path from 'path';
import { execFileSync, spawnSync } from 'child_process';
import os from 'os';
import { BASE_ENV, LOCAL_ENV } from './env-guard-cases';

/**
 * T029-01 (079 WP-06): the local edge mode - HTTPS from the clinic's own certificate authority.
 *
 * The security property this file exists for is a negative one: the profile that runs disconnected must carry **no public
 * certificate machinery at all**. No ACME (there is no authority to reach), no `on_demand_tls` and no `ask` (there are no clinic
 * addresses to certify, and the ask endpoint would be a network surface with nothing behind it), and no email or `tls <address>`
 * (a public certificate cannot be obtained without a public CA). That is asserted against the Caddyfile **with its comments
 * stripped**, because the prose in that file names all of these on purpose, and a scan that reads comments would pass a file that
 * also had them in code.
 *
 * The second property is that a clinic cannot end up believing it is secure when it is not: a certificate that cannot be issued is
 * a start-up failure, never a silent fall back to an untrusted one, and the address the browser is sent to must be a name that
 * resolves on that machine - a loopback address is refused with the line to add and where to add it.
 */

const repoRoot = path.resolve(__dirname, '../../..');
const modes = path.join(repoRoot, 'deploy/modes');

/**
 * A throwaway copy of the deploy tree with a `docker` on PATH that records the arguments it was called with, and a hosts file naming
 * clinic.local. The scripts are run against it, so an assertion can be about the file they leave behind and the stack they name - a test
 * that greps for the sentence printed next to a write passes whether or not the write happens, which is how a green suite sat on a script
 * that started the wrong stack.
 */
const fakeTree = (options: { init?: boolean } = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-local-'));
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(path.join(root, 'deploy/local'), { recursive: true });
  fs.copyFileSync(path.join(repoRoot, 'deploy/local/start.sh'), path.join(root, 'deploy/local/start.sh'));
  fs.copyFileSync(path.join(repoRoot, 'deploy/env.local.example'), path.join(root, 'deploy/env.local.example'));
  fs.writeFileSync(path.join(root, 'deploy/compose.yaml'), '');
  // T071-01: the local installation adds the backup-media override, so the script names two files and the copy needs both.
  fs.copyFileSync(path.join(repoRoot, 'deploy/compose.local.yaml'), path.join(root, 'deploy/compose.local.yaml'));
  fs.writeFileSync(path.join(root, 'deploy/local/trust-root.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  // T071-01: start.sh runs the backup-target guard as step 3. The guard has its own suite (backup-target-guard.test.ts); here it is a stub
  // so this suite asserts the script's behaviour on a refusal and on a pass, on a machine whose devices have nothing to do with the case.
  fs.mkdirSync(path.join(root, 'deploy/backup'), { recursive: true });
  fs.writeFileSync(path.join(root, 'deploy/backup/target-guard.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.mkdirSync(path.join(root, 'backup-disk'), { recursive: true })
  // T038-01: `--init` writes the backup private key to media that is not this machine's disk, and asks the disk (lsblk RM=1) rather than
  // comparing paths. This suite is about the edge mode, so the media is a folder here and the two commands answer for it: the key's
  // filesystem is a removable disk, the installation's is not.
  const keyMedia = path.join(root, 'key-media');
  fs.mkdirSync(keyMedia, { recursive: true });
  fs.writeFileSync(
    path.join(bin, 'df'),
    `#!/bin/sh\ncase "$*" in *key-media*) printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n/dev/sdb1 1000 0 1000 0%% /media/key\\n' ;; *) printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n/dev/sda1 1000 0 1000 0%% /\\n' ;; esac\nexit 0\n`,
    { mode: 0o755 },
  );
  fs.writeFileSync(
    path.join(bin, 'lsblk'),
    `#!/bin/sh\ncase "$*" in *PKNAME*) printf 'sdb\\n' ;; *RM*) printf '1\\n' ;; esac\nexit 0\n`,
    { mode: 0o755 },
  );
  if (!options.init) {
    fs.writeFileSync(
      path.join(root, 'deploy/.env'),
      `CLIENT_URL=https://clinic.local\nBACKUP_TARGET_DIR=${path.join(root, 'backup-disk')}\n`,
    );
  }
  const hosts = path.join(root, 'hosts');
  fs.writeFileSync(hosts, '127.0.0.1 clinic.local\n');
  const log = path.join(root, 'docker.log');
  const docker = (body: string) => fs.writeFileSync(path.join(bin, 'docker'), body, { mode: 0o755 });
  // The two docker calls whose output the script reads: `compose run ... age-keygen` at --init, which must answer with a recipient, and
  // `docker info --format {{.DockerRootDir}}`, which must answer with a directory that exists - the script asks rather than assuming
  // /var/lib/docker, so a host with rootless Docker or a moved data root is not told its backup disk was refused.
  const dataRoot = path.join(root, 'docker-data');
  fs.mkdirSync(dataRoot, { recursive: true });
  docker(
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\ncase "$*" in *"info --format"*) printf '%s\\n' '${dataRoot}' ;; *age-keygen*) printf '%s\\n' 'age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p' ;; esac\nexit 0\n`,
  );
  const run = (script: string, args: string[] = [], extraEnv: Record<string, string> = {}) => {
    const result = spawnSync('sh', [script, ...args], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, CLINIC_ROOT: root, CLINIC_HOSTS_FILE: hosts, ...extraEnv },
    });
    const dockerCalls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
    return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', dockerCalls };
  };
  return { root, bin, log, hosts, docker, run };
};

/** The Caddyfile as Caddy reads it: comments removed, so prose about `on_demand` is never mistaken for the directive. */
const code = (file: string): string =>
  fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => line.replace(/\s+#.*$/, ''))
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');

describe('EDGE_MODE=local carries no public certificate machinery', () => {
  const local = code(path.join(modes, 'local.caddy'));

  it('certifies every site from the local CA', () => {
    expect(local).toMatch(/\(edge_global\)\s*\{[^}]*\blocal_certs\b/);
  });

  it.each(['on_demand', 'on_demand_tls', 'ask', 'acme', 'acme_ca', 'email', 'tls '])('has no %s', (directive) => {
    expect(local).not.toContain(directive);
  });

  it('serves no catch-all site, because a disconnected installation has no clinic addresses', () => {
    // The snippet must exist (the Caddyfile imports it) and must be empty.
    const empty = /\(edge_sites\)\s*\{\s*\}/.exec(local);
    expect(empty).not.toBeNull();
    expect(local).not.toContain('https://');
  });

  it('proves the scan reads code rather than comments', () => {
    // The same directives are named in the file's prose; if stripping broke, this file would fail above for the wrong reason.
    const raw = fs.readFileSync(path.join(modes, 'local.caddy'), 'utf8');
    expect(raw).toContain('on_demand_tls');
    expect(raw.toLowerCase()).toContain('acme');
    expect(local).not.toContain('on_demand_tls');
  });

  it('and the same scan finds them where they belong, in the hosted mode', () => {
    const hosted = code(path.join(modes, 'caddy.caddy'));
    expect(hosted).toContain('on_demand_tls');
    expect(hosted).toContain('ask ');
  });
});

/**
 * Start `config/env.ts` against a complete environment - not a hand-built object - and return what it refused with, or null.
 * `jest.resetModules()` makes the import-time guard run again for the next case.
 */
const startUp = (env: Record<string, string>): string | null => {
  const saved = { ...process.env };
  jest.resetModules();
  try {
    for (const [name, value] of Object.entries(env)) process.env[name] = value;
    require('../../src/config/env');
    return null;
  } catch (error: any) {
    return error?.message ?? String(error);
  } finally {
    process.env = saved;
  }
};

describe('EDGE_MODE=local starts a production installation without a certificate secret', () => {
  it('starts with no TLS_ASK_TOKEN at all, because nothing is ever asked', () => {
    expect(startUp({ ...LOCAL_ENV, EDGE_MODE: 'local', TLS_ASK_TOKEN: '' })).toBeNull();
  });

  it('starts when a token is supplied anyway - unused, not a failure', () => {
    expect(startUp({ ...LOCAL_ENV, EDGE_MODE: 'local', TLS_ASK_TOKEN: 't'.repeat(44) })).toBeNull();
  });

  it('still requires the token where it protects something: EDGE_MODE=caddy', () => {
    expect(startUp({ ...BASE_ENV, EDGE_MODE: 'caddy', TLS_ASK_TOKEN: '' })).toContain('TLS_ASK_TOKEN');
  });

  it('refuses a mode it does not know, and names the three it does', () => {
    const message = startUp({ ...LOCAL_ENV, EDGE_MODE: 'acme-everywhere' });
    expect(message).toContain('EDGE_MODE');
    for (const mode of ['caddy', 'local', 'proxy']) expect(message).toContain(mode);
  });
});

describe('the address the clinic is sent to has to resolve on its own machine', () => {
  it('refuses a loopback CLIENT_URL and says which file to edit, for a local installation', () => {
    const message = startUp({ ...LOCAL_ENV, EDGE_MODE: 'local', CLIENT_URL: 'https://localhost:8443' });
    expect(message).toContain('points at a local host');
    expect(message).toContain('/etc/hosts');
    expect(message).toContain('drivers\\etc\\hosts');
    expect(message).toContain('local certificate');
  });

  it('keeps the hosted wording for a hosted installation', () => {
    const message = startUp({ ...BASE_ENV, CLIENT_URL: 'https://localhost:5173' });
    expect(message).toContain("set the clinic's real https address");
    expect(message).not.toContain('/etc/hosts');
  });
});

describe('the web entrypoint maps every mode to a scheme and refuses the rest', () => {
  const entrypoint = fs.readFileSync(path.join(repoRoot, 'deploy/web-entrypoint.sh'), 'utf8');

  it('serves https in local mode, like the default', () => {
    expect(entrypoint).toMatch(/\n\s*local\) EDGE_SCHEME="" ;;/);
  });

  it('names all three modes when it refuses one', () => {
    const line = entrypoint.split('\n').find((l) => l.includes('EDGE_MODE must be')) ?? '';
    for (const mode of ['caddy', 'local', 'proxy']) expect(line).toContain(mode);
  });

  it('is valid shell', () => {
    expect(() => execFileSync('sh', ['-n', path.join(repoRoot, 'deploy/web-entrypoint.sh')])).not.toThrow();
  });
});

describe('the run script refuses to start a clinic the machine cannot reach by name', () => {
  const script = path.join(repoRoot, 'deploy/local/start.sh');

  it('exists, is executable and is valid shell', () => {
    expect(fs.statSync(script).mode & 0o111).toBeGreaterThan(0);
    expect(() => execFileSync('sh', ['-n', script])).not.toThrow();
  });

  it('derives a clean name from a CRLF .env, by running the pipeline the script runs', () => {
    // A .env saved by a Windows editor has CRLF; a name with a trailing ^M is refused as "already in the file". The pipeline is
    // taken out of the script itself, so this fails if the script loses the tr and passes only if the effect is right.
    const text = fs.readFileSync(script, 'utf8');
    const line = text.split('\n').find((l) => l.includes('sed -n') && l.includes('CLIENT_URL='));
    expect(line).toBeDefined();
    // The pipeline reads the file by name in the script; here it reads stdin, and the trailing command substitution is dropped.
    const pipeline = (line as string)
      .slice((line as string).indexOf('sed -n'), (line as string).indexOf(')"'))
      .replace('"$ENV_FILE"', '');
    const out = execFileSync('sh', ['-c', `printf 'CLIENT_URL=https://clinic.local\\r\\n' | ${pipeline}`], { encoding: 'utf8' });
    expect(out.replace(/\n$/, '')).toBe('clinic.local');
  });

  it('records EDGE_MODE=local in deploy/.env, by running the script and reading the file it leaves', () => {
    // A mode exported for one run leaves the next plain `docker compose up` serving the public-CA mode and nothing says so. What is asserted
    // is the file after the run, not the sentence the script prints beside the write.
    const tree = fakeTree();
    const run = tree.run(path.join(tree.root, 'deploy/local/start.sh'));
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(fs.readFileSync(path.join(tree.root, 'deploy/.env'), 'utf8')).toMatch(/^EDGE_MODE=local$/m);
  });

  it('and starts the pilot stack by file, because a bare `docker compose up` from the root starts the development one', () => {
    const tree = fakeTree();
    const run = tree.run(path.join(tree.root, 'deploy/local/start.sh'));
    expect(run.status).toBe(0);
    // 079 (WP-06): the bundled Postgres and Redis are part of the local installation - `--profile local-services` - because a clinic's own
    // machine has no managed services, and without the profile `migrate` and the API had no database to reach on a fresh machine.
    expect(run.dockerCalls).toContain(
      'compose -f deploy/compose.yaml -f deploy/compose.local.yaml --profile local-services --env-file deploy/.env up -d',
    );
    expect(run.dockerCalls.filter((call) => /(^|\s)compose up\b/.test(call))).toEqual([]);
  });

  it('--init leaves an installation with real, distinct secrets and keeps the file it wrote', () => {
    // The header of env.local.example names GENERATE_ME, so a plain grep for the placeholder found it in the file --init had just written,
    // deleted that file and exited 1: the first command in the run sheet could not complete.
    const tree = fakeTree({ init: true });
    const run = tree.run(path.join(tree.root, 'deploy/local/start.sh'), ['--init'], {
      BACKUP_TARGET_DIR: path.join(tree.root, 'backup-disk'),
      AGE_KEY_OUT: path.join(tree.root, 'key-media/clinic-age.key'),
    });
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    const file = path.join(tree.root, 'deploy/.env');
    expect(fs.existsSync(file)).toBe(true);
    const env = fs.readFileSync(file, 'utf8');
    const assignments = env.split('\n').filter((line) => /^[A-Z0-9_]+=/.test(line));
    expect(assignments.length).toBeGreaterThan(20);
    for (const line of assignments) expect(line).not.toContain('GENERATE_ME');
    const value = (key: string) => (env.match(new RegExp(`^${key}=(.*)$`, 'm')) ?? [])[1];
    const appPassword = value('DB_APP_PASSWORD');
    // One value per role, and the same value in the role and in the connection string that logs in as it.
    expect(appPassword).toMatch(/^[a-f0-9]{48}$/);
    expect(value('DATABASE_URL')).toContain(`clinic_app:${appPassword}@`);
    expect(value('DATABASE_BYPASS_URL')).toContain(`clinic_bypass:${value('DB_BYPASS_PASSWORD')}@`);
    expect(value('DATABASE_MIGRATION_URL')).toContain(`postgres:${value('POSTGRES_PASSWORD')}@`);
    expect(new Set([appPassword, value('DB_BYPASS_PASSWORD'), value('JWT_SECRET'), value('REDIS_PASSWORD')]).size).toBe(4);
    // T071-01: the dump encrypts to a recipient generated at --init. Whether the private key file lands in deploy/secrets is the image's
    // job (`age-keygen -o` through the /keys mount), and this environment has no Docker, so only the script's own effect is asserted here.
    expect(value('BACKUP_AGE_RECIPIENT')).toMatch(/^age1/);
  });

  it('and the environment --init generates is one the API starts on', () => {
    // The reviewer booted a generated deploy/.env through config/env.ts by hand and it started. This is that check in the suite, so a later
    // edit to the example or to a replacement rule cannot leave an environment nobody ever starts until it is on the clinic's machine.
    const tree = fakeTree({ init: true });
    const run = tree.run(path.join(tree.root, 'deploy/local/start.sh'), ['--init'], {
      BACKUP_TARGET_DIR: path.join(tree.root, 'backup-disk'),
      AGE_KEY_OUT: path.join(tree.root, 'key-media/clinic-age.key'),
    });
    expect(run.status).toBe(0);
    const generated: Record<string, string> = {};
    for (const line of fs.readFileSync(path.join(tree.root, 'deploy/.env'), 'utf8').split('\n')) {
      if (!/^[A-Z0-9_]+=/.test(line)) continue;
      const at = line.indexOf('=');
      generated[line.slice(0, at)] = line.slice(at + 1);
    }
    expect(Object.keys(generated).length).toBeGreaterThan(40);
    // Replace the environment for the duration rather than layering the generated values on the runner's: the point is that *this file*
    // starts the API, whatever the runner happens to export. CI environments drift, and a key that leaked in from one would hide a key
    // the file is missing.
    const saved = { ...process.env };
    try {
      for (const key of Object.keys(process.env)) delete process.env[key];
      Object.assign(process.env, generated);
      jest.resetModules();
      expect(() => require('../../src/config/env')).not.toThrow();
    } finally {
      process.env = saved;
    }
  });

  it('writes the master key at the one name the stack mounts, readable by the API user', () => {
    const tree = fakeTree({ init: true });
    const run = tree.run(path.join(tree.root, 'deploy/local/start.sh'), ['--init'], {
      BACKUP_TARGET_DIR: path.join(tree.root, 'backup-disk'),
      AGE_KEY_OUT: path.join(tree.root, 'key-media/clinic-age.key'),
    });
    expect(run.status).toBe(0);
    const keyFile = path.join(tree.root, 'deploy/secrets/platform-master-key.json');
    expect(fs.existsSync(keyFile)).toBe(true);
    // The bind source, the bind target and the API's own PLATFORM_MASTER_KEY_FILE are one name in three places; two of them disagreed.
    const compose = fs.readFileSync(path.join(repoRoot, 'deploy/compose.yaml'), 'utf8');
    const source = (compose.match(/source:\s*\.\/secrets\/([\w.-]+)/) ?? [])[1];
    const target = (compose.match(/target:\s*(\/run\/secrets\/[\w.-]+)/) ?? [])[1];
    expect(source).toBe('platform-master-key.json');
    const example = fs.readFileSync(path.join(repoRoot, 'deploy/env.local.example'), 'utf8');
    expect(example).toContain(`PLATFORM_MASTER_KEY_FILE=${target}`);
    // 600 would be unreadable to uid 1000 inside the container: a bind mount keeps the host file's owner.
    expect(fs.statSync(keyFile).mode & 0o044).not.toBe(0);
    expect(JSON.parse(fs.readFileSync(keyFile, 'utf8')).keys.k1).toHaveLength(44);
  });

  it('refuses to bring the stack up when the backup target is empty, and says what to set', () => {
    // `deploy/compose.local.yaml` binds BACKUP_TARGET_DIR with `:?`, so an empty value makes `up` fail with a compose interpolation error.
    // The script has to say what to do instead, before the stack step.
    const tree = fakeTree();
    fs.writeFileSync(path.join(tree.root, 'deploy/.env'), 'CLIENT_URL=https://clinic.local\n');
    const run = tree.run(path.join(tree.root, 'deploy/local/start.sh'));
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('BACKUP_TARGET_DIR is empty');
    expect(run.stderr).toContain('BACKUP_TARGET_DIR=D:/clinic-backup');
    expect(run.dockerCalls.filter((call) => call.includes('up -d'))).toEqual([]);
  });

  it('refuses to bring the stack up when the backup target check fails', () => {
    const tree = fakeTree();
    fs.writeFileSync(path.join(tree.root, 'deploy/backup/target-guard.sh'), '#!/bin/sh\nexit 3\n', { mode: 0o755 });
    const run = tree.run(path.join(tree.root, 'deploy/local/start.sh'));
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('the backup target was refused');
    expect(run.dockerCalls.filter((call) => call.includes('up -d'))).toEqual([]);
  });

  it('says Docker could not be asked, not that the backup disk was refused, when docker info fails', () => {
    // A false failure that names the wrong culprit is as expensive as a false success: on a host with rootless Docker or a data root on
    // another disk, guessing /var/lib/docker made the script blame the backup target for a check it never ran.
    const tree = fakeTree();
    tree.docker(`#!/bin/sh\nprintf '%s\\n' "$*" >> '${tree.log}'\nexit 1\n`);
    const run = tree.run(path.join(tree.root, 'deploy/local/start.sh'));
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('could not ask Docker where its data lives');
    expect(run.stderr).not.toContain('the backup target was refused');
    expect(run.dockerCalls.filter((call) => call.includes('up -d'))).toEqual([]);
  });

  it('asks Docker for its data root instead of assuming /var/lib/docker', () => {
    const tree = fakeTree();
    const run = tree.run(path.join(tree.root, 'deploy/local/start.sh'));
    expect(run.status).toBe(0);
    expect(run.dockerCalls.some((call) => call.includes('info --format'))).toBe(true);
  });

  it('and does bring the stack up when the target is a different disk', () => {
    const tree = fakeTree();
    const run = tree.run(path.join(tree.root, 'deploy/local/start.sh'));
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('3/6  the backup target');
    expect(run.dockerCalls.filter((call) => call.includes('up -d'))).toHaveLength(1);
  });

  it('reads the pilot stack in the trust script too, not the development one', () => {
    const tree = fakeTree();
    // Answers `ps` with the running web service and does nothing for `cp`, so the script reaches its own refusal on a file that is not a
    // certificate - the exit code proves it read the stack, and the recorded call proves which stack.
    tree.docker(`#!/bin/sh\nprintf '%s\\n' "$*" >> '${tree.log}'\ncase "$*" in *" ps "*) echo web ;; esac\nexit 0\n`);
    const run = tree.run(path.join(repoRoot, 'deploy/local/trust-root.sh'));
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('not a certificate');
    expect(run.dockerCalls[0]).toBe(
      `compose -f ${tree.root}/deploy/compose.yaml --env-file ${tree.root}/deploy/.env ps --status running --services`,
    );
  });

  it('refuses a loopback name outright', () => {
    let message = '';
    let status: number | null = null;
    try {
      execFileSync('sh', [script, 'localhost'], { encoding: 'utf8', stdio: 'pipe' });
    } catch (error: any) {
      status = error.status;
      message = String(error.stderr ?? '');
    }
    expect(status).toBe(1);
    expect(message).toContain('loopback');
  });

  it('prints the hosts line and both platforms when the name does not resolve', () => {
    // A name that cannot be in any hosts file, so the assertion does not depend on this machine's configuration.
    let message = '';
    try {
      execFileSync('sh', [script, 'clinic-does-not-resolve.invalid'], { encoding: 'utf8', stdio: 'pipe' });
    } catch (error: any) {
      message = String(error.stdout ?? '');
    }
    expect(message).toContain('127.0.0.1 clinic-does-not-resolve.invalid');
    expect(message).toContain('/etc/hosts');
    expect(message).toContain('drivers\\etc\\hosts');
  });
});

describe('trusting the local root is idempotent and written down for both platforms', () => {
  const script = path.join(repoRoot, 'deploy/local/trust-root.sh');

  it('exists, is executable and is valid shell', () => {
    expect(fs.statSync(script).mode & 0o111).toBeGreaterThan(0);
    expect(() => execFileSync('sh', ['-n', script])).not.toThrow();
  });

  it('installs on Linux by fingerprint, so a second run is a no-op', () => {
    const text = fs.readFileSync(script, 'utf8');
    expect(text).toContain('update-ca-certificates');
    expect(text).toContain('already trusted');
    expect(text).toContain('-fingerprint -sha256');
  });

  it('prints the Windows commands, run twice, because the clinic install is Windows-first', () => {
    const out = execFileSync('sh', [script, '--windows'], { encoding: 'utf8' });
    const adds = out.split('\n').filter((line) => line.includes('certutil -addstore -f Root'));
    expect(adds).toHaveLength(2);
    expect(out).toContain('Administrator');
    expect(out).toContain('Firefox');
  });

  it('refuses an argument it does not understand instead of doing something', () => {
    let status: number | null = null;
    try {
      execFileSync('sh', [script, '--force'], { encoding: 'utf8', stdio: 'pipe' });
    } catch (error: any) {
      status = error.status;
    }
    expect(status).toBe(2);
  });

  it('fails loudly when there is no stack to read the root from, rather than reporting success', () => {
    // No docker in this environment, and the script says so and exits non-zero instead of pretending the root is trusted.
    let output = '';
    let status: number | null = null;
    try {
      execFileSync('sh', [script], { encoding: 'utf8', stdio: 'pipe' });
    } catch (error: any) {
      status = error.status;
      output = String(error.stderr ?? '');
    }
    expect(status).not.toBe(0);
    expect(output).toMatch(/docker|not running|root/i);
  });
});
