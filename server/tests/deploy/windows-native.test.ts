import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { DATA_DIRS } from '../../src/deploy/windows-layout';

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
 *  6. the order is the order the dependencies have, and a failure names its step;
 *  7. the binaries the recovery service runs are pinned releases in `Host\bin`, and the two directories it owns are created with its accounts.
 */

const ROOT = path.resolve(__dirname, '../../..');
const SCRIPT = path.join(ROOT, 'deploy/windows/native/native-stack.ps1');
// 079 (T030): the schema order moved into its own file, because the update apply runs the same five commands in a phase of its own. The properties
// below that are about that order are held against this file now - and the case 'runs the same database steps the Docker installation runs' is the
// one that keeps the two from drifting.
const SCHEMA = path.join(ROOT, 'deploy/windows/native/schema.ps1');
const WORKFLOW = path.join(ROOT, '.github/workflows/windows-native.yml');
const COMPOSE = path.join(ROOT, 'deploy/compose.yaml');
const EXAMPLE = path.join(ROOT, 'deploy/env.local.example');

const script = fs.readFileSync(SCRIPT, 'utf8');
const schema = fs.readFileSync(SCHEMA, 'utf8');
const workflow = fs.readFileSync(WORKFLOW, 'utf8');
const installHost = fs.readFileSync(path.join(ROOT, 'deploy/windows/setup/install-host.ps1'), 'utf8');
const installerNsh = fs.readFileSync(path.join(ROOT, 'desktop/installer/installer.nsh'), 'utf8');

/** What the Docker installation's one-shot `migrate` service runs, as the shell receives it. */
const migrateCommand = (): string => /command:\s*\['sh', '-c', '([^']+)'\]/.exec(fs.readFileSync(COMPOSE, 'utf8'))?.[1] ?? '';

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

  // 079 (#340): strict mode is what makes an unset read an error on its own line. Without it, step 9 wrote `CLINIC_CADDY_DATA=` + a variable
  // assigned ninety lines below, Caddy loaded an empty root, and the failure read as "the variable never arrived" - three CI cycles on one bug.
  // The check is that it is set at all, and set before anything runs: a `Set-StrictMode` after the first statement covers only the rest.
  it('runs under strict mode, from its first statement', () => {
    expect(script).toContain('Set-StrictMode -Version Latest');
    const strict = at(code, 'Set-StrictMode -Version Latest');
    // The parameter block comes first by syntax; everything else - the error preference, the step counter, the log path - comes after this.
    expect(strict).toBeLessThan(at(code, "$ErrorActionPreference = 'Stop'"));
    expect(strict).toBeLessThan(at(code, '$script:Total = 10'));
    expect(strict).toBeLessThan(at(code, 'function Say'));
    // And a trap, so a strict-mode error names the step it happened in rather than exiting with the step's own number.
    expect(code).toContain('trap {');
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

  it('names the installing account where the run needs it, and not on the root', () => {
    // The first real run of step 4: `initdb: error: could not create directory "C:/ProgramData/Kelancare": File exists` - about a directory that
    // was there, and that the running user could not read. `BUILTIN\Administrators` is deny-only in a non-elevated process token, so a tree whose
    // only grant is Administrators is a tree the person installing cannot walk into.
    //
    // The answer to that is no longer a grant: the two entry points refuse to start without an administrator's token
    // (`assert-install-elevation.ps1`), so the token running this step has the group enabled and Administrators reaches the person. The account is
    // still named where the run itself works - the database directory it has to create a cluster in - and **not** on the root, because a set on the
    // root that names a local account outlives the person: the account may be gone next month, and a later account given the same name would inherit
    // full control of the clinic's data (#741 follow-up).
    expect(script).toContain('$installerAccount = $env:USERNAME');
    expect(script).toContain("Set-DirectoryAcl -Path $DataRoot -Grant @(($ADMINS + ':(OI)(CI)F'), ($SYSTEM + ':(OI)(CI)F'))");
    expect(script).not.toContain("Set-DirectoryAcl -Path $DataRoot -Grant @(($ADMINS + ':(OI)(CI)F'), ($SYSTEM + ':(OI)(CI)F'), ($installerAccount");
    expect(script).toContain("Set-DirectoryAcl -Path $databaseDir -Grant @(($databaseAccount + ':(OI)(CI)F'), ($installerAccount + ':(OI)(CI)F'))");
    // The refusal is what makes the root's set sufficient, so the two are held together: a file that stops refusing and a root that names no user
    // would be a clinic whose installer cannot walk into its own data directory.
    expect(script).toContain(". (Join-Path $PSScriptRoot 'assert-install-elevation.ps1')");
    expect(script).toContain("Assert-InstallElevation -EntryPoint 'native-stack.ps1'");
    // And the failure explains itself: initdb's "File exists" on the parent is a permission on the parent, not content in the cluster.
    expect(script).toContain('is a permission on that directory rather than on the cluster');
  });

  it('gives each directory only the access it needs, and closes the .env', () => {
    expect(script).toContain('function Set-DirectoryAcl');
    expect(script).toContain('function Assert-AclClosed');
    // Per directory, not one grant over the whole tree: the database account reaches Database, and Configuration is not on its list.
    expect(script).toContain('Set-DirectoryAcl -Path $databaseDir');
    // `Uploads`, `Logs` and `Configuration` go through the shared set now (`instance-acl.ps1`), because the recovery installer and the repair path write
    // the same three and a list per script is a list the last writer wins. `Secrets` stays this script's own: nothing else writes it.
    expect(script).toContain("Set-InstanceDirectoryAcl -Path $configurationDir -Directory 'Configuration'");
    expect(script).toContain('Set-DirectoryAcl -Path $secretsDir');
    // `chmod 600` is a no-op under Git Bash on NTFS, so the file that holds the superuser password, the bypass password and the JWT secret is
    // given an ACL and the ACL is read back.
    expect(script).toContain('Set-DirectoryAcl -Path $envFile');
    expect(script).toContain('Assert-AclClosed -Path $envFile -Step 3');
    expect(script).toContain('AreAccessRulesProtected');
    expect(script).toContain('Everyone');
  });

  it('puts the executables the recovery service runs in Host\\bin, each pinned by digest', () => {
    // The recovery service runs age and WinSW; both arrive from a release asset named by a tag, not from `latest` and not from a package manager,
    // because a clinic's machine has neither. A download that returns a proxy's error page is still a file that exists, so each one is measured.
    expect(script).toContain("$binDir = Join-Path $hostDir 'bin'");
    expect(script).toContain("@{ Name = 'age'; File = 'age.exe'");
    expect(script).toContain("@{ Name = 'WinSW'; File = 'WinSW.exe'");
    expect(script).toContain("/releases/download/' + $AgeVersion + '/age-' + $AgeVersion + '-windows-amd64.zip'");
    expect(script).toContain("/releases/download/' + $WinSwVersion + '/WinSW-x64.exe'");
    expect(script).toContain('[string]$AgeVersion');
    expect(script).toContain('[string]$WinSwVersion');
    // Pinned to a version, not `latest`, and the same rule as the PostgreSQL archive: an install that picks up a new release on the day it runs is
    // not one anybody tested.
    expect(script).not.toContain('/releases/latest');
    // rclone is here because the recovery lane corrected the instruction: `backup.sh` writes even a local target through it and `check-key.sh` reads
    // through it, so a clinic with no off-site remote still runs it. The earlier "these two and nothing else" was wrong, and that lane's proof asserts
    // the file is present - which is how the two lanes report on each other instead of each assuming the other did it.
    // Verified by digest, not by size. A size floor passes an error page of the right size and cannot tell age 1.4.0 from 1.3.2 - the one
    // difference that matters here, since 1.4 writes a key format the 1.3 binary in the Docker backup image cannot read.
    // By digest, through the script's own `Get-FileDigest` - not `Get-FileHash`, which is the cmdlet that failed inside the installer's environment
    // and which a comment in the script still names for that reason.
    expect(script).toContain('function Get-FileDigest');
    expect(script).toContain('$binary.ArchiveSha256');
    expect(script).toContain('$binary.ArchiveSha256');
    expect(script).toContain('$binary.FileSha256');
    expect(script).toContain("'f48d8f8f9ebe903ab5027ed067652f2cc1db94bc206976430133b905dcd8e8c7'");
    expect(script).toContain("'2821a4ed191da07372acd302e5f6feae7a7985e285e1417765ebe74025af45f0'");
    expect(script).toContain("'224bc2a25e9a7897cd465fa77e1e042d8fe317e48ab45c6f8ae1f15452f8f99a'");
    expect(script).not.toContain('Minimum');
    expect(script).not.toContain('$size -lt');
    // rclone, for the reason the recovery lane gave: `backup.sh` writes even a local target through it, and `check-key.sh` reads through it, so a
    // clinic with no off-site remote still runs it. Its proof asserts the file is here and names the installer's step when it is not.
    expect(script).toContain("@{ Name = 'rclone'; File = 'rclone.exe'");
    expect(script).toContain("'dd427474e0cdb8bf1461c742340c893f153ec7bede92e5c1c80659248ec1dfa8'");
    expect(script).toContain("'a85e45ea173c71fba29698c784a2af6173a3baafc522e67b409c3de6c4ad80c7'");
    expect(script).toContain('[string]$RcloneVersion');
    expect(script).toContain("'https://github.com/rclone/rclone/releases/download/' + $RcloneVersion + '/rclone-' + $RcloneVersion + '-windows-amd64.zip'");
    // age-keygen comes out of the same verified archive as age, and the loop that extracts takes the list rather than one name per binary: a second
    // archive-backed tool would otherwise need its own branch, and that branch would be the place the next one forgot to add itself.
    expect(script).toContain("Also = @('age-keygen.exe')");
    expect(script).toContain('foreach ($wanted in (@($binary.File) + $binary.Also))');
    expect(script).toContain('if ($binary.Archive) {');
    // And the pinned digest is what decides whether an existing binary is kept: an `-AgeVersion` bump replaces it instead of reporting the old
    // one as already installed, which is the risk the parameter's own comment describes.
    expect(script).toContain('$existing = Get-FileDigest $target');
    expect(script).toContain('$existing -eq $binary.FileSha256');
    expect(script).toContain('is not the pinned release (sha256');
    expect(script).toContain('Remove-Item -LiteralPath $target -Force');
    // Idempotent: a binary already in place at the pinned release is left alone, so a second run does not re-download 20 MB.
    expect(script).toContain("if (Test-Path -LiteralPath $target) {");
  });

  it('creates the recovery service\'s two directories, with the recovery accounts on them', () => {
    // The recovery service's state (the backup heartbeat among it) and the local backup target. Its own directories rather than Logs, because a
    // service that can rewrite the record of when it last backed up can hide its own failure.
    expect(script).toContain("$recoveryDir = Join-Path $DataRoot 'Recovery'");
    expect(script).toContain("$backupsDir = Join-Path $DataRoot 'Backups'");
    expect(script).toContain('Set-DirectoryAcl -Path $recoveryDir');
    expect(script).toContain('Set-DirectoryAcl -Path $backupsDir');
    expect(script).toContain('[string[]]$RecoveryAccounts');
    // One direction, and it is the one that matters: a directory this script creates must be one `windows-layout.ts` - which the plan asserts - names.
    // An installer that invents a directory writes a clinic's data somewhere nobody backs up. Not the reverse direction: the layout lists `Updates`
    // and, until #307 merges, `Redis`, and this script creates neither.
    const created = [...script.matchAll(/\$[a-zA-Z]+Dir = Join-Path \$DataRoot '([^']+)'/g)].map((match) => match[1]);
    const planned = DATA_DIRS.map((entry) => entry.name);
    expect(created.length).toBeGreaterThanOrEqual(7);
    for (const dir of created) {
      expect(planned).toContain(dir);
    }
    // One writer per installation: the heartbeat is the native service's file here, and `backup.sh` keeps it inside the Docker image.
    // #956: under `Recovery\published`, the directory the API is granted read on, so readiness can open the file the service writes.
    expect(script).toContain("'BACKUP_HEARTBEAT_FILE' -Value (Join-Path (Join-Path $recoveryDir 'published') 'backup-heartbeat')");
  });

  it('verifies the PostgreSQL archive by content, and removes what the installer does not install', () => {
    // The archive is passed in by path, so its name proves nothing: a digest is the only check that the 324 MB unpacked into Program Files is the
    // build this installer was tested against.
    expect(script).toContain('[string]$PostgresZipSha256');
    // 079 (#419): the pinned value lives in `archive-digest.ps1` and nowhere else - one copy, because five copies of a digest and a sentence can drift
    // while each still passes its own comparison. What this case holds is that this script *uses* the pin: it loads the shared file and compares what
    // it finds against the value it was given. "The number appears exactly once" is `test-archive-digest.ps1`'s rule, over every consumer.
    // The statement, not the word: `archive-digest.ps1` also appears in the comment above this line, so matching the filename would pass with the
    // dot-source deleted - and the dot-source is the line whose absence breaks the `-PostgresZipSha256` override.
    expect(script).toContain(". (Join-Path $PSScriptRoot '..\\setup\\archive-digest.ps1')");
    expect(script).toContain('$pgDigest -ne $PostgresZipSha256.ToLower()');
    expect(script).toContain('-PostgresZipSha256 ');
    // The archive is a full EDB distribution: pgAdmin is 680 MB of its 840 and StackBuilder is a second updater with its own network path. The tree
    // this installer documents has neither, and a comment that says so while the directory sits there is the defect this removes.
    expect(script).toContain("foreach ($unused in @('pgAdmin 4', 'StackBuilder', 'doc'))");
    expect(script).toContain('Remove-Item -LiteralPath $path -Recurse -Force');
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
      'the binaries',
      'the installation secrets',
      'the database cluster',
      'the server configuration',
      'the PostgreSQL service',
      // The program is copied into the installation at the head of this step, before anything runs it: the migrations and the API run from
      // Host\app, not from the payload they were installed out of.
      'the program, the database and its roles',
      'the API and the worker',
      'the gateway',
    ];
    let previous = -1;
    for (const step of steps) {
      const index = at(script, 'Head ' + (steps.indexOf(step) + 1) + " '" + step + "'");
      expect(index).toBeGreaterThan(previous);
      previous = index;
    }
    expect(script).toContain('$script:Total = 10');
    // The secrets exist before initdb, because initdb is given the owner password the file already carries - one source for it, not a second
    // copy in the configuration directory.
    expect(at(script, '$env:CLINIC_ENV_FILE = ConvertTo-PosixPath')).toBeLessThan(at(script, "'--pwfile='"));
    expect(at(script, "'register'")).toBeLessThan(at(script, 'Invoke-ClinicSchema'));
    // The schema before the services that use it: an API service installed before the migrations starts, fails its boot and restarts until the
    // failure counter runs out - which is a red service, not a red step.
    // The migration command, whichever way it is invoked: `node <prisma cli> migrate deploy`, because a payload has a runtime and no npm and `npx`
    // is a script in npm's bin directory. The property is that the migrations run before the services that need the tables.
    expect(at(script, 'Invoke-ClinicSchema')).toBeLessThan(at(script, "Head 8 'the API and the worker'"));
    expect(at(script, "Head 8 'the API and the worker'")).toBeLessThan(at(script, "Head 9 'the gateway'"));
  });

  it('runs the schema through the one file that owns it, and can be told to leave it to the update apply', () => {
    // 079 (T030): the update apply replaces the program and then migrates in a phase of its own, because its journal has to name `migrating` before
    // anything migrates. A setup that migrated during the replacement would leave a machine whose journal says `replacing` while the schema was half
    // applied - so the installer has to be able to stop before it, and the order has to live in one file for both callers.
    expect(script).toContain(". (Join-Path $PSScriptRoot 'schema.ps1')");
    expect(script).toContain('[switch]$NoSchema');
    // And the starts and the readiness waits are behind `-NoStart`. `-NoSchema` alone was not enough: the setup would have registered the services and
    // started them again right after the fence stopped them, so the migration would run against a clinic that is answering - the state the fence
    // exists to prevent - with the new program on the old schema.
    expect(script).toContain('[switch]$NoStart');
    // Four, and each one named rather than counted. The count of three was catching "a `-NoStart` block that starts or waits for nothing"; naming what
    // each block is for catches the same thing and says which one. The fourth is 079's: the wait for the gateway to issue the root certificate the API
    // reads, which is a wait, not a start, and belongs behind the same switch.
    const guards = [...script.matchAll(/if \(-not \$NoStart\) \{/g)].map((match) => match.index ?? -1);
    expect(guards.length).toBe(4);
    // Each block is cut at its own closing brace, not at the next guard: the last one runs to the end of the file, and a slice that wide would contain
    // half the script and pass whatever was asked of it.
    const blockAt = (start: number): string => {
      let depth = 0;
      for (let i = start; i < script.length; i += 1) {
        if (script[i] === '{') depth += 1;
        else if (script[i] === '}') {
          depth -= 1;
          if (depth === 0) return script.slice(start, i + 1);
        }
      }
      return script.slice(start);
    };
    // Each guard is named by what it is for, so a fifth one added for no reason, or one of these turned into a no-op, fails here and says which.
    const named = [
      /@\('start', \$service\.Name\)/, // step 8: the API and the worker
      /\$gatewayStart = Invoke-Native/, // step 9: the gateway
      /\$clinicUrl = /, // step 9: the wait for the clinic to answer with the certificate verified
      /\$grantArguments \+= '-Wait'/, // step 9 (079): the grant waits for the gateway to issue the root the API reads
    ];
    const idle = guards.map(blockAt).filter((block) => !named.some((pattern) => pattern.test(block)));
    expect(idle).toEqual([]);
    const guarded = at(script, 'if (-not $NoStart) {');
    // By the arguments, not by the variable: step 6 also starts something (`pg_ctl`), and the first `$start =` in the file is that one.
    expect(at(script, "@('start', $service.Name)")).toBeGreaterThan(guarded);
    expect(at(script, '$gatewayStart = Invoke-Native')).toBeGreaterThan(guarded);
    expect(at(script, '$clinicUrl = ')).toBeGreaterThan(guarded);
    // The registration itself is not guarded: the services have to exist, with their accounts and grants, before anything can start them.
    expect(at(script, '$install = Invoke-Native -Exe $serviceExe')).toBeLessThan(guarded);
    // The gateway's own account is set before its guard, which is the second of the three.
    const gatewayGuard = [...script.matchAll(/if \(-not \$NoStart\) \{/g)].map((match) => match.index ?? -1)[1];
    expect(gatewayGuard).toBeGreaterThan(guarded);
    expect(at(script, 'Set-ServiceLogonAccount -Name $GatewayServiceName')).toBeLessThan(gatewayGuard);
    const skip = at(script, 'if ($NoSchema) {');
    const call = at(script, '$schema = Invoke-ClinicSchema');
    expect(call).toBeGreaterThan(skip);
    expect(call).toBeLessThan(at(script, "Head 8 'the API and the worker'"));
    // Every sentence the installer printed before this change is still the sentence it prints: the step number and the command's own words.
    expect(script).toContain("Fail 7 'the roles to be created'");
    expect(script).toContain("Fail 7 'the migrations to apply'");
    expect(script).toContain("Fail 7 'the queue schema to be installed'");
    // And the file itself is held to the same two rules as the installer: ASCII, and the PowerShell a clinic has.
    expect([...schema].every((character) => character.charCodeAt(0) < 128)).toBe(true);
    expect(schema.startsWith('#Requires -Version 5.1')).toBe(true);
    expect(schema).toContain('function Invoke-ClinicSchema');
  });

  it('fails by step number, with what it expected and what it got', () => {
    const calls = [...script.matchAll(/Fail (\d+)/g)].map((match) => Number(match[1]));
    expect(calls.length).toBeGreaterThan(12);
    for (const step of calls) expect(step).toBeGreaterThanOrEqual(1);
    for (const step of calls) expect(step).toBeLessThanOrEqual(10);
    expect(script).toContain("Say ('FAILED at step '");
    expect(script).toContain('  expected: ');
    expect(script).toContain('  got:      ');
  });

  it('gives pg_ctl a -P only when there is a password to give it', () => {
    // The first run that reached step 6: `pg_ctl.exe: option requires an argument -- P`. PowerShell 5.1 drops an empty argument while it builds a
    // native command line, so `-P ''` arrived as a bare `-P`. NetworkService, the default account, has no password, so the flag is omitted.
    expect(script).toContain('if ($ServicePassword -ne \'\') { $registerArgs += @(\'-P\', $ServicePassword) }');
    expect(script).not.toContain("'-U', $ServiceAccount, '-P', ''");
    expect(script).toContain('[string]$ServicePassword');
  });

  it('runs the same database steps the Docker installation runs, in the same order', () => {
    // Step 8 failed the first time it ran against a database this script built: the API started, connected, and exited with "pg-boss is not installed".
    // `20261219030000_queue_schema` creates the schema and grants it, but the tables inside it are pg-boss's own, created by `queue-schema.js` - and this
    // script ran the roles and the migrations and stopped there. This is held against the Docker installation's own list rather than against a copy of it:
    // a step added there has to be added here or this case fails.
    const steps = migrateCommand().split('&&').map((step) => step.trim()).filter(Boolean);
    expect(steps.length).toBeGreaterThanOrEqual(5);
    const marker = (step: string): string => /dist\/cli\/[\w-]+\.js/.exec(step)?.[0] ?? 'prisma';
    let previous = -1;
    // Held against `schema.ps1`, which owns the order now: the installer and the update apply both call it, so a step added to one of them and not the
    // other is impossible by construction, and a step added to the Docker installation and not here still fails this case.
    for (const step of steps) {
      const index = schema.indexOf(marker(step), previous + 1);
      expect(index).toBeGreaterThan(previous);
      previous = index;
    }
    // Two role runs, not one: the second grants on the objects the migrations created.
    expect(schema.split("'dist/cli/db-roles.js'").length - 1).toBe(2);
  });

  it('places stock that predates the shelf on every upgrade, and a failure there does not keep the clinic from its release (#870)', () => {
    // The command is run by a real shell with `node` and `npx` replaced by functions, so what is proven is the operators and not their spelling.
    const run = (failing: string) => {
      const stub = `step() { echo "ran $*"; case "$*" in *${failing}*) return 1;; esac; }; node() { step "$@"; }; npx() { step "$@"; }; `;
      const { status, stdout } = spawnSync('sh', ['-c', stub + migrateCommand()], { encoding: 'utf8' });
      return { status, placed: stdout.includes('ran dist/cli/backfill-stock-allocations.js --apply'), said: stdout.includes('was not placed on a shelf') };
    };
    expect(run('nothing-fails')).toEqual({ status: 0, placed: true, said: false });
    expect(run('backfill-stock-allocations')).toEqual({ status: 0, placed: true, said: true });
    // The other steps still stop the upgrade, and nothing is placed on a database they left half done.
    expect(run('migrate')).toEqual({ status: 1, placed: false, said: false });
    expect(run('queue-schema')).toEqual({ status: 1, placed: false, said: false });

    // The one step in the schema that does not stop the installation: it becomes a warning the caller prints, and never a refusal.
    const placed = schema.slice(at(schema, '$placed = & $run'));
    expect(placed).toContain("@('dist/cli/backfill-stock-allocations.js', '--apply')");
    const warning = placed.slice(placed.indexOf('if ($placed.Code -ne 0)'));
    expect(warning).toContain('$warnings += ');
    expect(warning).toContain('was not placed on a shelf');
    // A warning, not a refusal: the answer object is never built as a failure on this path.
    expect(warning.slice(0, warning.indexOf('return'))).not.toContain('$false');
  });

  it('waits for the API rather than assuming it started, and says what was not ready', () => {
    expect(script).toContain("'/health/ready'");
    expect(script).toContain('function Wait-Http');
    expect(script).toContain('function Wait-Postgres');
    // The services' own logs, named after the service: the API is no longer a foreground process with a log this script opens, it is
    // `clinic-api`, and WinSW writes clinic-api.out.log and clinic-api.err.log beside the others in Logs. The rule the case holds - a failure names
    // the file to read - is unchanged; only the names moved with the process.
    expect(script).toContain("foreach ($suffix in @('.out.log', '.err.log'))");
    expect(script).toContain("$path = Join-Path $logsDir ($name + $suffix)");
    // The phrase without its apostrophe: the script has it inside a PowerShell single-quoted string, where the apostrophe is doubled, and an
    // assertion that spells the doubling wrong is an assertion about the quoting rather than about the rule.
    expect(script).toContain('own output is above and in');
    expect(script).toContain("log_directory = 'log'");
  });
});

describe('the native stack, as an installation rather than a database', () => {
  it('runs the API and the worker as two services with two roles', () => {
    // One installation, two processes: `PROCESS_ROLE=api` runs the HTTP tier and no scheduler, `PROCESS_ROLE=worker` runs the queue and the
    // schedulers and no routes. One process doing both would start every scheduler once, which is right, and would take sign-in down with the
    // first job that fails, which is not.
    expect(script).toContain("Role = 'api'");
    expect(script).toContain("Role = 'worker'");
    expect(script).toContain('<env name="PROCESS_ROLE" value="');
    expect(script).toContain('<env name="WORKER_HEALTH_PORT" value="');
    // The worker answers for itself: a service in the Running state with a queue it could not open is the failure this waits out.
    expect(script).toContain("$WorkerHealthPort + '/health'");
    // The accounts are virtual service accounts, and they are granted after they exist - `icacls` cannot map an account the SCM has not created.
    expect(script).toContain("'NT SERVICE\\' + $service.Name");
    // The witness moved with the mechanism: the accounts are granted through the shared set now, and the call that writes it in step 8 is
    // `$shared = Repair-ServicePermissions …` - named by its assignment because the `-ServicesOnly` path above calls the same function, and the first
    // match would be a call that happens before any service exists.
    expect(at(script, 'Get-Service -Name $service.Name')).toBeLessThan(at(script, '$shared = Repair-ServicePermissions'));
  });

  it('reads back the account a started service runs as, from one definition both paths load', () => {
    // #1070. The read-back that catches a service defined for `NT SERVICE\clinic-api` and running as LocalSystem lived in this file, so it ran only
    // when the installation started the services itself - and the update apply starts them with `-NoStart` behind it. It is one file now, dot-sourced
    // here and by `deploy/windows/update/apply-update.ps1`, and both starts read the account back through it.
    expect(script).toContain(". (Join-Path $PSScriptRoot '..\\setup\\service-account.ps1')");
    expect(script).toContain('Test-RunningAccount -Name $service.Name');
    expect(script).toContain('Test-RunningAccount -Name $GatewayServiceName');
    // Carried rather than shared, that is the drift this shape exists to stop: two copies of what a clinic writer must run as.
    expect(script).not.toContain('function Get-RunningAccount');
    expect(script).not.toContain('function Test-RunningAccount');
  });

  it('names in the payload preflight every script the installation loads or runs', () => {
    // The preflight is the payload's contract: a file missing from it is a step that fails half way through with a message about a file nobody can find.
    // `service-account.ps1` was added to the tree and to native-stack's dot-sources and not to this list (#1080's review), so a payload missing it would
    // have failed at the moment it was dot-sourced on a clinic's machine rather than before anything ran.
    //
    // Three sources, because the payload's contract is wider than one file's loads (#1081's review): what `native-stack.ps1` loads, what `install-host.ps1`
    // loads, and what `installer.nsh` runs straight out of the payload. Each script resolves against its own folder, which is what `Join-Path` does.
    const loads = (text: string, folder: string): string[] => {
      const found: string[] = [];
      for (const match of text.matchAll(/Join-Path \$PSScriptRoot '([^']+\.ps1)'/g)) found.push(match[1]);
      // The named form of the same call, and a path built by hand: a load this cannot see is a load nothing checks, so both are read rather than assumed
      // absent.
      for (const match of text.matchAll(/Join-Path -Path \$PSScriptRoot -ChildPath '([^']+\.ps1)'/g)) found.push(match[1]);
      for (const match of text.matchAll(/"\$PSScriptRoot\\([^"]+\.ps1)"/g)) found.push(match[1]);
      return found.map((file) => path.posix.normalize(`${folder}/${file.replace(/\\/g, '/')}`).replace(/\//g, '\\'));
    };
    const loaded = [
      ...loads(script, 'deploy/windows/native'),
      ...loads(installHost, 'deploy/windows/setup'),
      // `installer.nsh` runs these out of the payload with `nsExec::ExecToStack`, which is a run rather than a load and just as fatal when missing. The
      // entry point is excluded: it is the file whose preflight this is, so requiring it here would be circular, and the installer that runs it names
      // it in the same macro.
      ...[...installerNsh.matchAll(/\$INSTDIR\\resources\\payload\\([^"]+\.ps1)/g)]
        .map((match) => match[1].replace(/\//g, '\\'))
        .filter((file) => file !== 'install-host.ps1'),
    ];
    expect(loaded.length).toBeGreaterThanOrEqual(9);
    // Bounded to the list itself, from its opening brace to the closing one: a name that appears anywhere in the file - at a load site, or inside the
    // parameter text above the list - would otherwise satisfy this, and `install-host.ps1` was passing its own membership that way. The list is the
    // contract; the rest of the file is not.
    const required = (() => {
      const start = installHost.indexOf('$required = @(');
      expect(start).toBeGreaterThan(-1);
      const end = installHost.indexOf('\n)', start);
      expect(end).toBeGreaterThan(start);
      return installHost.slice(start, end);
    })();
    expect(required).toContain("'deploy\\windows\\setup\\runtime-pin.ps1'");
    expect(loaded.filter((file) => !required.includes(`'${file}'`))).toEqual([]);

    // And no load form goes unread: every line that builds a `.ps1` path from `$PSScriptRoot` has to be one of the three shapes above. A fourth shape is
    // a file this case cannot see, which is the same hole one syntax away - so it fails here rather than passing quietly.
    const accepted = [
      /Join-Path \$PSScriptRoot '[^']*\.ps1'/,
      /Join-Path -Path \$PSScriptRoot -ChildPath '[^']*\.ps1'/,
      /"\$PSScriptRoot\\[^"]*\.ps1"/,
    ];
    const unrecognised = [script, installHost]
      .flatMap((text) => text.split('\n'))
      .filter((line) => line.includes('$PSScriptRoot') && /\.ps1/.test(line))
      .filter((line) => !accepted.some((pattern) => pattern.test(line)));
    expect(unrecognised).toEqual([]);
  });

  it('puts the clinic behind its own gateway, on its own name', () => {
    // The gateway is Caddy, pinned by content: a binary an installation downloads is a supply-chain question and the answer is the hash. The
    // version is the one `deploy/web.Dockerfile` pins, which is the one the desktop proof runs.
    expect(script).toContain("[string]$CaddyZipSha256 = 'ad93112d335ee687100c4c9f11bced16ca590377976b7fe7883882b9e797e472'");
    // Pinned in the table, not checked by an inline comparison: Caddy is a release asset like age and rclone, so its archive digest is the row's
    // `ArchiveSha256` and the download is checked against that, once, for every binary.
    expect(script).toContain("Name = 'caddy'; File = 'caddy.exe'");
    expect(script).toContain('ArchiveSha256 = $CaddyZipSha256.ToLower()');
    expect(script).toContain("FileSha256 = '2622e239c79df700b0eb92cbd950d1edee365e155a7859f358f0e55f002df591'");
    expect(script).toContain('if ($downloaded -ne $binary.ArchiveSha256)');
    expect(script).toContain("'deploy\\windows\\native\\Caddyfile'");
    // The name is in the hosts file and read back: the API refuses a loopback CLIENT_URL, so an installation whose name does not resolve cannot
    // start at all, and "it was written" is not the same claim as "it resolves".
    expect(script).toContain("$hostsLine = '127.0.0.1 ' + $clinicHost");
    expect(script).toContain('the hosts file does not hold the line after it was written');
    expect(script).toContain("[string]$ClinicAddress = 'https://clinic.local'");
  });

  it('asserts HTTPS with the certificate verified, not with verification skipped', () => {
    // The one assertion that covers the chain, the store and the gateway together. `-SkipCertificateCheck` would pass against a certificate nobody
    // trusts - the state this step exists to leave behind - so it must not appear in this script at all.
    expect(script).not.toContain('SkipCertificateCheck');
    expect(script).toContain("$clinicUrl = 'https://' + $clinicHost + '/health/ready'");
    expect(script).toContain('to answer 200 with the certificate verified');
    // And the store is read back against the record the trust step wrote: the record alone would only say what the step believed.
    expect(script).toContain("$markerFile = Join-Path $DataRoot 'trusted-root.json'");
    expect(script).toContain('$certificate.Thumbprint -eq $record.thumbprint');
  });

  it('runs the installer\'s own trust step rather than a second copy of it', () => {
    // The elevated moment the decision names is the install, and the script that does the trusting is the one the desktop installer carries -
    // generated with this address, exactly as the electron build generates it. A second implementation would drift from the one that records the
    // thumbprint the uninstaller removes.
    expect(script).toContain("Join-Path $script:RepoRoot 'desktop\\installer\\trust-root.ps1.in'");
    expect(script).toContain("-replace '@@CLINIC_ADDRESS@@', $ClinicAddress");
    // A failed trust step must never fail the install: a clinic with the product and no certificate can be helped, the reverse cannot.
    expect(script).toContain('the install continues, and the shell');
    expect(script).toContain('$trustCode = [string]$trust.Code');
  });

  it('grants the services read access to what they run, rather than assuming Program Files does', () => {
    // A virtual service account is not `Users`: a directory under Program Files that inherits its permissions grants it nothing. The gateway reads
    // the app it serves and its own Caddyfile; the API and the worker read the tree they run from and the supervisor the SCM starts them by. Added
    // rather than set, because `Host` inherits from Program Files and the recovery service's account already reads age and rclone from `Host\bin`.
    expect(script).toContain('function Add-DirectoryGrant');
    expect(script).toContain('Add-DirectoryGrant -Path $siteRoot -Grant $gatewayRead');
    expect(script).toContain('Add-DirectoryGrant -Path $gatewayDir -Grant $gatewayRead');
    expect(script).toContain('Add-DirectoryGrant -Path $binDir');
    // What they run is the program and the runtime in the installation, `Host\app` and `Host\node`, not a tree they were installed from.
    expect(script).toContain('Add-DirectoryGrant -Path $programDir -Grant $programRead');
    expect(script).toContain('Add-DirectoryGrant -Path $runtimeDir -Grant $programRead');
    // And after the install, before the start: registering the service is what creates the virtual account, and `icacls` cannot map an account the
    // SCM has not made yet. The first run of this step failed on exactly that, at the directory that holds every secret the installation has.
    expect(at(script, '$gatewayInstall = Invoke-Native')).toBeLessThan(at(script, "Set-SecretsAcl -Path $secretsDir -ReadAccounts @("));
    expect(at(script, "Set-SecretsAcl -Path $secretsDir -ReadAccounts @(")).toBeLessThan(at(script, '$gatewayStart = Invoke-Native'));
    // And the grants wait for the account to resolve: a virtual account becomes resolvable a moment after `install` returns, not during it, and the
    // second run of the gateway step proved that with "No mapping between account names and security IDs was done" on the directory that holds every
    // secret. Ordering alone was not enough; the wait is the fix.
    expect(script).toContain('function Wait-Account');
    expect(at(script, 'Wait-Account -Name')).toBeLessThan(at(script, '$shared = Repair-ServicePermissions'));
    // Granted by the SID the wait returned, not by the name it was asked for: the name lookup is the part that failed twice, because .NET resolving
    // `NT SERVICE\clinic-gateway` does not mean `icacls` will. `*S-1-5-...` takes the second lookup out of the grant entirely.
    // Granted by the SID the read-back returned, not by the name it was asked for. The grant itself goes through the shared set now, and the account
    // joins it here - `Get-RegisteredServiceSid` is the one place that turns a registered service into a SID.
    expect(script).toContain('$sharedApi += $sid');
    expect(script).toContain("'*' + $gatewaySid + ':(OI)(CI)M'");
    expect(script).toContain("'*' + $gatewaySid + ':(OI)(CI)RX'");
    expect(script).toContain("Set-SecretsAcl -Path $secretsDir -ReadAccounts @(('*' + $apiSid)");
  });

  it('gives the gateway its configuration through Caddy own envfile', () => {
    // WinSW's <env> entries did not reach the process: `caddy adapt` answered "missing root path" at the storage line, which is what the Caddyfile
    // says when the placeholder is empty. `--envfile` is Caddy's own flag, the file is four lines this script writes, and the Caddyfile stays one
    // file that every machine gets.
    expect(script).toContain('--envfile "$gatewayEnv"');
    expect(script).toContain("$gatewayEnv = Join-Path $gatewayDir 'clinic.env'");
    expect(script).not.toContain('<env name="CLINIC_HOST"');
    // And what was written is printed, because "the file we wrote" and "the file it read" are the two things that can differ.
    expect(script).toContain("Say ('    ' + $gatewayXml + ':')");
  });

  it('gives the gateway every placeholder its Caddyfile reads', () => {
    // The Caddyfile reads its paths and its name as {$PLACEHOLDERS}, and the script writes the values into clinic.env. Nothing tied the two: rename a
    // key in the script and every case stays green while Windows fails at step 9 with "missing root path" - which is what the first run of the
    // gateway did, for a different reason. So the names are read out of the Caddyfile and each one is required in the file the script writes.
    const caddyfile = fs.readFileSync(path.join(ROOT, 'deploy/windows/native/Caddyfile'), 'utf8');
    const placeholders = [...new Set([...caddyfile.matchAll(/\{\$([A-Z0-9_]+)\}/g)].map((match) => match[1]))];
    expect(placeholders.length).toBeGreaterThanOrEqual(4);
    for (const name of placeholders) {
      expect(script).toContain("'" + name + "='");
    }
    // And the envfile is the only way they arrive: the service's <env> entries are gone.
    expect(script).toContain('--envfile "$gatewayEnv"');
    // Written with a value, not only with a key: `$caddyData` is read by the envfile and was assigned further down the script, so the key was there
    // and the value was $null - no strict mode, so no error, and Caddy got `storage` with no root, which is the same failure as an unset variable.
    // The placeholder case above would not have caught it; this one does.
    expect(at(script, "$caddyData = Join-Path")).toBeLessThan(at(script, "CLINIC_CADDY_DATA='"));
    expect(at(script, "$siteRoot = Join-Path")).toBeLessThan(at(script, "CLINIC_SITE_ROOT='"));
    expect(at(script, "$ApiPort = ")).toBeGreaterThan(-1);
  });

  it('builds the clinic app in every lane that brings the stack up', () => {
    // Step 9 serves the built app, so a lane that skips the build fails on a missing index.html and reads as something else - which is how the
    // recovery lane failed once. Both lanes build it the way the web image does.
    for (const file of ['windows-native.yml', 'windows-recovery.yml']) {
      const text = fs.readFileSync(path.join(ROOT, '.github/workflows', file), 'utf8');
      expect(text).toContain('npm run build -w client');
      expect(text).toContain('VITE_API_URL: /api/v1');
    }
  });
});

describe('the payload the setup carries', () => {
  const installHost = fs.readFileSync(path.join(ROOT, 'deploy/windows/setup/install-host.ps1'), 'utf8');
  const buildPayload = fs.readFileSync(path.join(ROOT, 'deploy/windows/setup/build-payload.ps1'), 'utf8');
  const setupWorkflow = fs.readFileSync(path.join(ROOT, '.github/workflows/windows-setup.yml'), 'utf8');
  // The step names, in the order the job runs them. Anchored on the `- name:` lines rather than on prose about them: a comment that mentions a step
  // is not the step, and a check that cannot tell the two apart proves nothing.
  const stepNames = [...setupWorkflow.matchAll(/^ {6}- name: (.+)$/gm)].map((match) => match[1].trim());

  it("runs the installation with the payload's own runtime, shell, binaries and app", () => {
    // The point of the payload is that a clinic's machine has none of these. If the entry point fell back to the PATH for any of them, the install
    // would work on a developer's machine and fail on the one it exists for.
    expect(installHost).toContain("'-RepoRoot', $PayloadRoot");
    expect(installHost).toContain("'-BinariesDir', (Join-Path $PayloadRoot 'bin')");
    expect(installHost).toContain("'-NodeExe', (Join-Path $PayloadRoot 'node\\node.exe')");
    expect(installHost).toContain("'-BashPath', (Join-Path $PayloadRoot 'git\\usr\\bin\\bash.exe')");
    expect(installHost).toContain("'-ClientDist', (Join-Path $PayloadRoot 'client\\dist')");
    expect(installHost).toContain("'-TrustScript', (Join-Path $PayloadRoot 'desktop\\installer\\trust-root.ps1.in')");
    // The exit code is the step that failed, and it is passed through rather than flattened: the installer shows it, and the log is named after it.
    expect(installHost).toContain('exit $code');
  });

  it('names every piece before it runs anything', () => {
    // A payload missing one file otherwise fails half way through an installation, with a message about that file and nothing about the payload.
    for (const piece of ['deploy\\windows\\native\\native-stack.ps1', 'node\\node.exe', 'git\\usr\\bin\\bash.exe', 'server\\dist\\server.js', 'client\\dist\\index.html', 'bin\\caddy.exe', 'bin\\WinSW.exe']) {
      expect(installHost).toContain(piece);
    }
    expect(installHost).toContain('postgresql-*-windows-x64-binaries.zip');
  });

  it('runs the clinic from the installation, not from the payload it was installed out of', () => {
    // The payload is a download, and the installer deletes it. Both Node services used to take their executable and their working directory from
    // the payload root, so the first thing an installer that cleaned up after itself would do is stop the API and the worker. The program and the
    // runtime are copied into Host\app and Host\node, and nothing below that copy reaches back into the payload for either.
    expect(script).toContain("$programDir = Join-Path $hostDir 'app'");
    expect(script).toContain("$runtimeDir = Join-Path $hostDir 'node'");
    expect(script).toContain("$nodeExePath = Join-Path $runtimeDir 'node.exe'");
    expect(script).toContain('$serverDir = $programDir');
    expect(script).not.toContain("$serverDir = Join-Path $script:RepoRoot 'server'");
    expect(script).not.toContain('$nodeExePath = $NodeExe');
    expect(script).toContain("'dist', 'prisma', 'node_modules'");
    // Inside Program Files a directory grants a virtual service account nothing, and step 8 starts the services before step 9 runs: the read grants
    // for the program and the runtime are made in step 8, before the first start, not with the gateway's.
    expect(script).toContain('Add-DirectoryGrant -Path $runtimeDir -Grant $programRead');
    expect(at(script, 'Add-DirectoryGrant -Path $runtimeDir')).toBeLessThan(at(script, "-ArgList @('start', $service.Name)"));
    // And the lane proves it rather than taking the copy's word: the payload is deleted and the services restarted before the clinic is asked for
    // its address, so an installation still running from where it was unpacked fails on the runner.
    expect(setupWorkflow).toContain("Remove-Item -LiteralPath 'D:\\payload'");
    expect(stepNames.indexOf('the payload is deleted, and the clinic still runs')).toBeGreaterThan(
      stepNames.indexOf('the clinic, installed from the payload')
    );
    expect(stepNames.indexOf('the clinic answers, and the services are running')).toBeGreaterThan(
      stepNames.indexOf('the payload is deleted, and the clinic still runs')
    );
  });

  it('proves the payload\'s shell can run the script it is carried for', () => {
    // The first install from the payload failed at step 3 with `deploy/local/start.sh: line 87: dirname: command not found`, and the next line
    // reported `deploy/env.local.example is missing from this checkout` - one missing coreutil wearing two hats, because `start.sh` computes its root
    // with `dirname "$0"` and an empty root makes every path under it missing. The shell's own `usr\bin` goes on the PATH before it is called, and
    // both scripts ask the question rather than assuming the answer.
    expect(script).toContain('$bashDir = Split-Path -Parent $bash');
    expect(script).toContain("$env:PATH = $bashDir + ';' + $env:PATH");
    expect(script).toContain("'dirname /a/b && pwd'");
    // 079 (#359): the payload build's probe runs every tool the pruned shell must still hold, by name - the payload it carries is smaller now, and the claim
    // that the smaller shell works is only worth the run.
    expect(buildPayload).toContain('dirname /a/b && pwd');
    expect(buildPayload).toMatch(/openssl version/);
    expect(buildPayload).toMatch(/chmod --version/);
    expect(buildPayload).toContain('$bashExe = Join-Path $gitTarget');
  });

  it('sets the module path before it asks for a module, and names the module it cannot load', () => {
    // Two failures in a row with one cause: a PowerShell started by an installer's `nsExec` inherits a `PSModulePath` that does not point at the
    // modules Windows PowerShell ships, so `Get-FileHash` was "not recognized" at step 2 and `Get-Acl` "could not be loaded" at step 3. The path is set
    // explicitly, and the modules are loaded before step 1 so a shell that cannot load them says which one and why - instead of the installation
    // discovering it three steps later.
    expect(installHost).toContain('$env:PSModulePath = ');
    expect(installHost).toContain("Join-Path $PSHOME 'Modules'");
    expect(installHost).toContain('Import-Module -Name $module -ErrorAction Stop');
    expect(at(installHost, '$env:PSModulePath = ')).toBeLessThan(at(installHost, 'Import-Module -Name $module'));
    expect(at(installHost, 'Import-Module -Name $module')).toBeLessThan(at(installHost, '$nativeStack = Join-Path $PayloadRoot'));
    for (const module of ['Microsoft.PowerShell.Security', 'Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Management']) {
      expect(installHost).toContain(module);
    }
  });

  it('depends on no PowerShell module for the work it does on the machine', () => {
    // The first install from the setup died at step 2 with `The term 'Get-FileHash' is not recognized`: a PowerShell started by an installer's `nsExec`
    // inherits an environment where `Microsoft.PowerShell.Utility` does not autoload, while the same script runs perfectly from a normal shell. A cmdlet
    // that lives in a module is a step that fails in the one context this suite cannot reproduce, so the work is done by .NET instead: the digests, the
    // zip extraction and the HTTP GET.
    const code = script.split('\n').filter((line) => !line.trim().startsWith('#'));
    for (const cmdlet of ['Get-FileHash', 'Expand-Archive', 'Invoke-WebRequest']) {
      expect(code.some((line) => line.includes(cmdlet))).toBe(false);
    }
    expect(script).toContain('function Get-FileDigest');
    expect(script).toContain('System.Security.Cryptography.SHA256');
    expect(script).toContain('System.IO.Compression.ZipFile');
    expect(script).toContain('System.Net.WebRequest');
  });

  it("checks a pinned binary's companions against their own digest", () => {
    // `age-keygen.exe` is the tool that generates the key every backup is encrypted to. It sat in the table as a name to be tested for existence
    // while the README said each file was checked against the same pinned digest: a substituted key generator beside a verified `age.exe` hands over
    // the clinic's backups. Every companion now carries a digest, in the payload and after the archive is unpacked.
    expect(script).toContain('AlsoSha256');
    expect(script).toContain('1549c7049be32695594bedd09bbd352a94b6013a9d5c43364f3c6cd7a09ab61c');
    expect(script).toContain('Get-CompanionPin');
    expect(script).toContain('$companionDigest = Get-FileDigest $companion');
    // A row with a companion and no digest for it is a script defect, not a machine's problem: it throws by name rather than comparing to $null.
    expect(script).toContain('add it to AlsoSha256 in the pinned table');
  });

  it('creates the machine it claims, instead of describing one', () => {
    // A `windows-latest` image ships Git for Windows and Node.js, so a lane that only says "a machine that has nothing" passes on fallbacks a
    // clinic's machine cannot use: -BashPath and -NodeExe would be arguments nothing had to honour. The step moves Git off the disk and runs on a
    // PATH with no Node.js, and it fails if either is still reachable afterwards.
    expect(stepNames).toContain('the machine has no Git and no Node.js');
    expect(setupWorkflow).toContain('Rename-Item -LiteralPath $git');
    expect(setupWorkflow).toContain('.off-the-machine');
    expect(setupWorkflow).toContain("if (Test-Path -LiteralPath 'C:\\Program Files\\Git\\bin\\bash.exe')");
    for (const probe of ['git.exe', 'node.exe', 'npm.cmd']) { expect(setupWorkflow).toContain(probe); }
    // Not `bash.exe`: the image carries `C:\Windows\System32\bash.exe` (WSL) and System32 is on the PATH this step runs with, so probing it by name
    // fails on a machine where Git is genuinely gone. Git's own shell is asked about by its path instead.
    expect(setupWorkflow).toContain('C:\\Windows\\System32\\bash.exe');
    expect(setupWorkflow).not.toContain("'bash.exe', 'node.exe'");
    // Node.js is moved by directory, not by PATH entry: the runner prepends the paths `actions/setup-node` wrote to `GITHUB_PATH` to every step's
    // PATH, so a step that sets its own PATH still has the tool cache on it. That is how this step failed the first time - `node.exe still resolves
    // to C:\hostedtoolcache\windows\node\...` - and the probe asks with `-All`, because a second copy behind the first is the same defect.
    expect(setupWorkflow).toContain('hostedtoolcache');
    expect(setupWorkflow).toContain("$version.Name + '.off-the-machine'");
    expect(setupWorkflow).toContain('Get-Command $probe -All');
    // The install step runs under the emptied PATH, and Git and Node are put back before the runner's own post steps need them.
    const installAt = setupWorkflow.indexOf('- name: the clinic, installed from the payload');
    expect(setupWorkflow.slice(installAt, installAt + 900)).toContain('PATH:');
    expect(stepNames).toContain('Git and Node back, for the steps after this');
    expect(setupWorkflow).toContain('if: always()');
  });

  it('stages its binaries through the script that verifies them, rather than a second list', () => {
    // The payload's binaries are the ones native-stack.ps1 pins and verifies - staged by that script with -BinariesOnly, so a version bump is one
    // edit in one file. A download list here would be the second place to forget it.
    expect(buildPayload).toContain("'-BinariesOnly'");
    expect(buildPayload).toContain('deploy\\windows\\native\\native-stack.ps1');
    for (const tool of ['caddy_', 'age-v', 'rclone-v', 'WinSW-x64']) {
      expect(buildPayload).not.toContain(tool);
    }
    // The one thing it does fetch itself is the portable shell, and that is pinned by digest like the binaries: a payload that installs a shell from
    // an unpinned URL is the same defect.
    expect(buildPayload).toContain('PortableGitSha256');
    expect(buildPayload).toContain('Get-FileHash');
  });
});

describe('the gateway configuration', () => {
  it('serves the app, the API and the authority root from one site', () => {
    const caddyfile = fs.readFileSync(path.join(ROOT, 'deploy/windows/native/Caddyfile'), 'utf8');
    // The site is the clinic's name, and its certificate comes from Caddy's own authority - the option `deploy/modes/local.caddy` sets for a
    // disconnected installation. `skip_install_trust` because the elevated install does the trusting, and a service account cannot write the store.
    expect(caddyfile).toContain('https://{$CLINIC_HOST}');
    expect(caddyfile).toContain('local_certs');
    expect(caddyfile).toContain('skip_install_trust');
    // The API on the loopback port the service binds, and the one path the trust step and the shell read the authority's root from.
    expect(caddyfile).toContain('reverse_proxy 127.0.0.1:{$CLINIC_API_PORT}');
    expect(caddyfile).toContain('handle /local-ca.crt');
    // The SPA fallback, as `deploy/Caddyfile`'s clinic site has it: a client-side route is not a 404.
    expect(caddyfile).toContain('try_files {path} /index.html');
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

  it('posts the native stack\'s own log on the pull request when it fails', () => {
    // A job log needs a token and the reviewer does not have one. The desktop proof has had this step since it cost three rounds of reading a red
    // nobody could see; the native stack - now the thing that installs the clinic - did not, which is what made a step-9 failure unreadable.
    const step = workflow.slice(at(workflow, "- name: the native stack's log, on the pull request"));
    expect(step).toContain("Get-ChildItem -Path $env:TEMP -Filter 'native-stack-*.log'");
    expect(step).toContain('gh pr comment');
    expect(step).toContain('function Redact');
    expect(step).toContain('if: failure()');
  });

  it('keeps what it built, where a person can download it', () => {
    // WP-06 #153: the job built `desktop/dist/KelanCare-Setup-0.1.0.exe` and the runner threw it away - `/actions/runs/<id>/artifacts` was empty
    // and `/releases` was empty, so "try it on a Windows machine" had nothing to try.
    //
    // #787 then split the two jobs: this one installs the native stack and opens the shell-only window-proof fixture, and it builds the fixture, not
    // the clinic's installer - `windows-installer.yml` builds the real setup. The #153 guarantee is kept on both halves rather than dropped from the
    // one that changed: a lane that builds something a person is meant to download uploads it, pinned by SHA like every other action in this tree,
    // after the step that builds it.
    // Anchored on the `- name:` lines and not on the phrases: the comments above each step name the step, so a substring search finds the
    // comment first and a check built on it passes while the step it meant sits anywhere. That is exactly what this case did before review - it
    // accepted the upload moved immediately above the proof step's own name line, because the proof step's *comment* still came first.
    const stepAt = (name: string): number => at(workflow, '- name: ' + name);
    const fixture = workflow.slice(stepAt('the desktop window proof fixture'));
    expect(fixture).toMatch(/uses: actions\/upload-artifact@[0-9a-f]{40}/);
    expect(fixture).toContain('path: desktop/dist-window-proof/KelanCare-Window-Proof.exe');
    expect(fixture).toMatch(/retention-days: \d+/);
    expect(stepAt('the desktop shell, installed and opened')).toBeLessThan(stepAt('the desktop window proof fixture'));

    const setupWorkflow = fs.readFileSync(path.join(ROOT, '.github/workflows/windows-installer.yml'), 'utf8');
    expect(setupWorkflow).toMatch(/uses: actions\/upload-artifact@[0-9a-f]{40} # v4\s+with:\s+name: kelancare-setup/);
    expect(setupWorkflow).toContain('path: desktop/dist/*.exe');
    // A lane whose whole point is a downloadable installer fails rather than warns when there is nothing to upload.
    expect(setupWorkflow).toContain('if-no-files-found: error');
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

/**
 * The probe that runs after an install, and the two rows #956 added to it.
 *
 * This suite cannot run PowerShell, so it holds the shape of the rows rather than their answer: the marker, the right, and a failure branch that names
 * the same marker the pass does. The rows themselves run on a Windows runner in `windows-recovery.yml` and `windows-setup.yml`, which is where the
 * answer comes from.
 */
describe('the access probe, on the two directories under Recovery', () => {
  const probe = fs.readFileSync(path.join(ROOT, 'deploy/windows/setup/assert-service-access.ps1'), 'utf8');

  it('asks the API about the directory it reads and the one it writes (#956)', () => {
    // The recovery installer described these two grants for months and never applied them: the status document, the backup index and the heartbeat
    // were unreadable to the API, and a restore request could not be published at all - with every lane green, because nothing asked.
    expect(probe).toContain("Directory = 'published'; Right = 'ReadData'");
    expect(probe).toContain("Directory = 'requests'; Right = 'CreateFiles'");
    expect(probe).toContain("Marker = 'published-read'");
    expect(probe).toContain("Marker = 'requests-write'");
    // By effective access, the same mechanism as the rows above it - not an ACL read by a script that agrees with the thing it is checking.
    expect(probe).toContain('Test-EffectiveRight -Path $path -Sid $sid -Right');
    // And the failure branch names the marker the pass does, so a red is distinguishable from a note and from the other rows.
    expect(probe).toContain("[row=' + $product.Marker + '-missing]");
    expect(probe).toContain("[row=' + $product.Marker + ']");
  });
});
