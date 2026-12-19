import fs from 'fs';
import path from 'path';

/**
 * 079 (WP-06): the native Windows installation, and the job that runs it.
 *
 * `deploy/windows/native/native-stack.ps1` is the first piece of the native path: PostgreSQL from the EDB binaries as a Windows service, the
 * schema, and the API answering `/health/ready` - with no Docker anywhere. It cannot run here (there is no Windows machine in this environment),
 * so this suite holds the properties that make it runnable there, and `.github/workflows/windows-native.yml` runs it on a real Windows runner.
 *
 * The properties, each of which a later edit could quietly break:
 *
 *  1. it is pure ASCII and declares PowerShell 5.1 - the version a clinic's machine has, and the one that reads a script without a BOM in the
 *     ANSI code page, so a stray dash is a parse error on the machine and nothing here;
 *  2. it does not need Docker, and it does not name it;
 *  3. the secrets come from `start.sh --init --init-only` - the same file, the same placeholders, the same master key as every other
 *     installation, rather than a second list to drift;
 *  4. the order is the order the dependencies have: the tree, PostgreSQL, the cluster, the configuration, the service, the secrets, the
 *     schema, the API;
 *  5. it fails by step number, like the installer, so a report from a clinic's machine says where it stopped;
 *  6. the three keys that only make sense inside a container are rewritten for a machine, and so are the four connection strings;
 *  7. the workflow runs it on `windows-latest`, with the same PostgreSQL major the harness runs.
 */

const ROOT = path.resolve(__dirname, '../../..');
const SCRIPT = path.join(ROOT, 'deploy/windows/native/native-stack.ps1');
const WORKFLOW = path.join(ROOT, '.github/workflows/windows-native.yml');
const COMPOSE = path.join(ROOT, 'deploy/compose.yaml');

const script = fs.readFileSync(SCRIPT, 'utf8');
const workflow = fs.readFileSync(WORKFLOW, 'utf8');

const at = (haystack: string, needle: string): number => {
  const index = haystack.indexOf(needle);
  expect(index).toBeGreaterThan(-1);
  return index;
};

describe('the native Windows stack, as a file', () => {
  it('is pure ASCII and declares the PowerShell a clinic has', () => {
    // PowerShell 5.1 reads a script without a byte order mark in the ANSI code page: one Arabic comment or one typographic dash is a parse
    // error on the machine and nothing at all here.
    expect([...script].every((character) => character.charCodeAt(0) < 128)).toBe(true);
    expect(script.startsWith('#Requires -Version 5.1')).toBe(true);
  });

  it('never runs Docker', () => {
    // The whole point of the path: the clinic's machine has no Docker, no WSL2 and no hypervisor. Prose may say so - and the closing line
    // does - but no executable line may reach for it.
    const code = script
      .split('\n')
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n')
      .toLowerCase();
    expect(code).not.toContain('docker.exe');
    expect(code).not.toContain("'docker'");
    expect(code).not.toContain('compose');
    expect(code).not.toContain('docker ');
  });

  it('takes its secrets from start.sh, so the placeholder list stays in one place', () => {
    expect(script).toContain("'--demo', '--init', '--init-only'");
    // And it keeps what is already there: a second run must not rewrite an installation's secrets.
    expect(script).toContain("already exists: the installation''s secrets are kept");
  });

  it('rewrites the keys that only make sense inside a container', () => {
    // `env.local.example` names paths that exist in the compose image and a host that is a compose service: on a machine all of them are
    // wrong, and the API either refuses to start or answers 503 on a directory that is not there.
    for (const key of ['PLATFORM_MASTER_KEY_FILE', 'UPLOAD_DIR', 'BACKUP_HEARTBEAT_FILE']) {
      expect(script).toContain("'" + key + "'");
    }
    // Each connection string is rebuilt rather than patched: the host was a compose service, and the owner's password in the .env is not the
    // one initdb was given, so replacing the host alone leaves a URL that authenticates as nobody.
    expect(script).toContain('function Set-DatabaseUrl');
    expect(script).toContain("'^(postgresql://)([^:]+):([^@]*)@([^/]+)(/.*)$'");
    for (const key of ['DATABASE_URL', 'DATABASE_BYPASS_URL', 'DATABASE_MIGRATION_URL', 'DATABASE_SESSION_STORE_URL']) {
      expect(script).toContain("'" + key + "'");
    }
    // The owner's password is the one initdb was given, and it is kept where the next run can read it.
    expect(script).toContain('owner-password.txt');
    expect(script).toContain("'POSTGRES_PASSWORD'");
    // The rewrite keeps a CRLF file's line endings and proves it took, the same two rules the installer learned the hard way.
    expect(script).toContain("'(?im)^' + [regex]::Escape($Key) + '=[^\\r\\n]*'");
    expect(script).toContain('after being set to');
  });

  it('runs the steps in the order their dependencies have', () => {
    const steps = ['the installation tree', 'PostgreSQL binaries', 'the database cluster', 'the server configuration', 'the PostgreSQL service', 'the installation secrets', 'the database and its roles', 'the API'];
    let previous = -1;
    for (const step of steps) {
      const index = at(script, 'Head ' + (steps.indexOf(step) + 1) + " '" + step + "'");
      expect(index).toBeGreaterThan(previous);
      previous = index;
    }
    expect(script).toContain('$script:Total = 8');
    // The service comes up before anything connects to it, and the schema before the API starts.
    expect(at(script, "'register'")).toBeLessThan(at(script, "'dist/cli/db-roles.js'"));
    expect(at(script, "'dist/cli/db-roles.js'")).toBeLessThan(at(script, '$api = Start-Process'));
    expect(at(script, "'prisma', 'migrate', 'deploy'")).toBeLessThan(at(script, '$api = Start-Process'));
  });

  it('fails by step number, with what it expected and what it got', () => {
    // The same contract as the installer: a report from a clinic's machine says where it stopped without anybody reading the script.
    const calls = [...script.matchAll(/Fail (\d+)/g)].map((match) => Number(match[1]));
    expect(calls.length).toBeGreaterThan(10);
    for (const step of calls) expect(step).toBeGreaterThanOrEqual(1);
    for (const step of calls) expect(step).toBeLessThanOrEqual(8);
    expect(script).toContain("Say ('FAILED at step '");
    expect(script).toContain('  expected: ');
    expect(script).toContain('  got:      ');
  });

  it('waits for the API rather than assuming it started, and says what was not ready', () => {
    expect(script).toContain("'/health/ready'");
    expect(script).toContain('function Wait-Http');
    expect(script).toContain('function Wait-Postgres');
    // A failure prints the API's own output and the server's log, because the next thing anyone does is read them.
    expect(script).toContain('api.out.log');
    expect(script).toContain('api.err.log');
    expect(script).toContain("log_directory = 'log'");
  });
});

describe('the Windows job that runs it', () => {
  it('runs on windows-latest, on a pull request, and calls the script', () => {
    expect(workflow).toContain('runs-on: windows-latest');
    expect(workflow).toContain('pull_request:');
    expect(workflow).toContain('deploy\\windows\\native\\native-stack.ps1');
    expect(workflow).toContain('-PostgresZip');
  });

  it('uses the same PostgreSQL major as the harness', () => {
    const compose = fs.readFileSync(COMPOSE, 'utf8');
    const major = /postgres:(\d+)-alpine/.exec(compose)?.[1];
    expect(major).toBe('16');
    expect(workflow).toContain('postgresql-' + major + '.');
    // Pinned to a version, not to `latest`: an install that picks up a new minor on the day it runs is not one anybody tested.
    expect(workflow).toMatch(/postgresql-\d+\.\d+-\d+-windows-x64-binaries\.zip/);
  });

  it('builds the server the way the services run it, before the stack starts', () => {
    // The stack runs `node dist/server.js`; without the build the eighth step fails on a missing file, which is a slow way to learn it.
    expect(at(workflow, 'npm run build')).toBeLessThan(at(workflow, 'native-stack.ps1'));
    expect(script).toContain('dist\\server.js');
  });
});
