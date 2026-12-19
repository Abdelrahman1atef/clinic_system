import fs from 'fs';
import path from 'path';

/**
 * 079 (WP-06): the native Windows installation, and the job that runs it.
 *
 * `deploy/windows/native/native-stack.ps1` is the first piece of the native path: PostgreSQL from the EDB binaries as a Windows service, the
 * schema, and the API answering `/health/ready` - with no Docker anywhere. It cannot run here (there is no Windows machine in this environment),
 * so this suite holds the properties that make it survivable on one, and `.github/workflows/windows-native.yml` runs it on a real Windows runner.
 *
 * The properties, each of which a later edit could quietly break:
 *
 *  1. it is pure ASCII and declares PowerShell 5.1 - the version a clinic's machine has, and the one that reads a script without a BOM in the
 *     ANSI code page, so a stray dash is a parse error on the machine and nothing here;
 *  2. it never runs Docker;
 *  3. the secrets come from `start.sh --init --init-only`, and they are written into the tree the plan names rather than into a checkout;
 *  4. every connection string in the file is rewritten, found rather than listed - a fifth `DATABASE_*` key must not need an edit here;
 *  5. the permissions are per directory, the `.env` is closed to everything but the accounts that need it, and both are read back;
 *  6. the order is the order the dependencies have, and a failure names its step.
 */

const ROOT = path.resolve(__dirname, '../../..');
const SCRIPT = path.join(ROOT, 'deploy/windows/native/native-stack.ps1');
const WORKFLOW = path.join(ROOT, '.github/workflows/windows-native.yml');
const COMPOSE = path.join(ROOT, 'deploy/compose.yaml');
const EXAMPLE = path.join(ROOT, 'deploy/env.local.example');

const script = fs.readFileSync(SCRIPT, 'utf8');
const workflow = fs.readFileSync(WORKFLOW, 'utf8');

/** The script's executable lines: the comments explain, they do not run. */
const code = script
  .split('\n')
  .filter((line) => !line.trim().startsWith('#'))
  .join('\n');

const at = (haystack: string, needle: string): number => {
  const index = haystack.indexOf(needle);
  expect(index).toBeGreaterThan(-1);
  return index;
};

describe('the native Windows stack, as a file', () => {
  it('is pure ASCII and declares the PowerShell a clinic has', () => {
    expect([...script].every((character) => character.charCodeAt(0) < 128)).toBe(true);
    expect(script.startsWith('#Requires -Version 5.1')).toBe(true);
  });

  it('never runs Docker', () => {
    // Prose may say the stack needs none - and does. What must not appear is a way to run it.
    expect(code.toLowerCase()).not.toContain('docker.exe');
    expect(code.toLowerCase()).not.toContain("'docker'");
    expect(code.toLowerCase()).not.toContain('compose');
    expect(code.toLowerCase()).not.toContain('docker ');
  });

  it('takes its secrets from start.sh, into the tree the plan names', () => {
    expect(script).toContain("'--demo', '--init', '--init-only'");
    // `--demo` is a decision for this piece, not a property of a clinic installation: the line above the claim says so rather than letting
    // "the same .env as every installation" imply a backup key this piece does not create.
    expect(script).toContain('--demo` is hardcoded in this piece');
    // Converted, not passed through: Git Bash treats the backslashes of `C:\ProgramData\...` as escapes, so `sed` and `chmod` report a file that
    // does not exist while bash's own redirection beside them writes it - which is how the first real run failed at this step.
    expect(script).toContain('$env:CLINIC_ENV_FILE = ConvertTo-PosixPath $envFile');
    expect(script).toContain('$env:CLINIC_MASTER_KEY_FILE = ConvertTo-PosixPath $masterKey');
    expect(script).toContain('function ConvertTo-PosixPath');
    // Configuration and Secrets, not the checkout: the ACLs below protect a directory, and a checkout is not one.
    expect(script).toContain("$envFile = Join-Path $configurationDir '.env'");
    expect(script).toContain("$masterKey = Join-Path $secretsDir 'platform-master-key.json'");
    expect(script).toContain("already exists: the installation''s secrets are kept");
  });

  it('rewrites every connection string in the file, found rather than listed', () => {
    // #302 adds `DATABASE_QUEUE_URL` to the example. A rewrite that names four keys leaves the fifth pointing at the compose service, and the
    // failure arrives three steps later as a queue that cannot start. So the rule is "every value that starts postgresql://", and the set
    // rewritten is checked against the set present.
    expect(script).toContain('function Update-DatabaseUrls');
    expect(script).toContain("'(?im)^([A-Z0-9_]+)=postgresql://[^\\r\\n]*'");
    expect(script).toContain('if ($after.Count -ne $found.Count)');
    expect(script).toContain('$urls = Update-DatabaseUrls');
    // No enumeration in the executable lines: not one `DATABASE_*` key is named.
    for (const key of ['DATABASE_URL', 'DATABASE_BYPASS_URL', 'DATABASE_MIGRATION_URL', 'DATABASE_SESSION_STORE_URL', 'DATABASE_QUEUE_URL']) {
      expect(code).not.toContain(key);
    }
    // The password is left alone: it is the one the role was created with, and only the host was ever a fact about Docker.
    expect(script).toContain("'^(postgresql://[^:]+:[^@]*@)([^/]+)(/.*)$'");
  });

  it('rewrites the keys that only make sense inside a container', () => {
    for (const key of ['PLATFORM_MASTER_KEY_FILE', 'UPLOAD_DIR', 'BACKUP_HEARTBEAT_FILE']) {
      expect(script).toContain("'" + key + "'");
    }
    // The two rules the Docker installer learned the hard way: no end anchor, because .NET's multiline `$` does not match before a CRLF's `\r`,
    // and an evaluator rather than a replacement string, because `$` in a password is a value.
    expect(script).toContain("'(?im)^' + [regex]::Escape($Key) + '=[^\\r\\n]*'");
    expect(script).toContain("$Key + '=' + $Value }");
    expect(script).toContain('after being set to');
  });

  it('gives each directory only the access it needs, and closes the .env', () => {
    expect(script).toContain('function Set-DirectoryAcl');
    expect(script).toContain('function Assert-AclClosed');
    // Per directory, not one grant over the whole tree: the database account reaches Database, and Configuration is not on its list.
    expect(script).toContain('Set-DirectoryAcl -Path $databaseDir');
    expect(script).toContain('Set-DirectoryAcl -Path $configurationDir');
    expect(script).toContain('Set-DirectoryAcl -Path $secretsDir');
    expect(script).toContain('$configGrants');
    // `chmod 600` is a no-op under Git Bash on NTFS, so the file that holds the superuser password, the bypass password and the JWT secret is
    // given an ACL and the ACL is read back.
    expect(script).toContain('Set-DirectoryAcl -Path $envFile');
    expect(script).toContain('Assert-AclClosed -Path $envFile -Step 3');
    expect(script).toContain('AreAccessRulesProtected');
    expect(script).toContain('Everyone');
  });

  it('bounds the archive expansion and names the step it failed in', () => {
    // 324 MB unpacked by PowerShell 5.1 prints nothing while it works: without a bound the only thing that ends it is the job timeout, and the
    // run reads as a hang instead of a failure with a step number.
    expect(script).toContain('Wait-Job -Job $job -Timeout $ExpandTimeoutSeconds');
    expect(script).toContain('it was still expanding after');
  });

  it('runs the steps in the order their dependencies have', () => {
    const steps = [
      'the installation tree',
      'PostgreSQL binaries',
      'the installation secrets',
      'the database cluster',
      'the server configuration',
      'the PostgreSQL service',
      'the database and its roles',
      'the API',
    ];
    let previous = -1;
    for (const step of steps) {
      const index = at(script, 'Head ' + (steps.indexOf(step) + 1) + " '" + step + "'");
      expect(index).toBeGreaterThan(previous);
      previous = index;
    }
    expect(script).toContain('$script:Total = 8');
    // The secrets exist before initdb, because initdb is given the owner password the file already carries - one source for it, not a second
    // copy in the configuration directory.
    expect(at(script, '$env:CLINIC_ENV_FILE = ConvertTo-PosixPath')).toBeLessThan(at(script, "'--pwfile='"));
    expect(at(script, "'register'")).toBeLessThan(at(script, "'dist/cli/db-roles.js'"));
    expect(at(script, "'prisma', 'migrate', 'deploy'")).toBeLessThan(at(script, '$api = Start-Process'));
  });

  it('fails by step number, with what it expected and what it got', () => {
    const calls = [...script.matchAll(/Fail (\d+)/g)].map((match) => Number(match[1]));
    expect(calls.length).toBeGreaterThan(12);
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
    expect(at(workflow, 'npm run build')).toBeLessThan(at(workflow, 'native-stack.ps1'));
    expect(script).toContain('dist\\server.js');
  });

  it('would cover a connection string added to the example without an edit to the script', () => {
    // The property #302 needs: whatever `env.local.example` holds, the rewrite covers it. Counted from the example rather than typed here, so a
    // fifth URL is covered by construction and a key-specific rewrite would fail this case instead of failing on a clinic's machine.
    const urls = fs
      .readFileSync(EXAMPLE, 'utf8')
      .split('\n')
      .filter((line) => /^[A-Z0-9_]+=postgresql:\/\//.test(line));
    expect(urls.length).toBeGreaterThanOrEqual(4);
    expect(script).toContain("'(?im)^([A-Z0-9_]+)=postgresql://[^\\r\\n]*'");
  });
});
