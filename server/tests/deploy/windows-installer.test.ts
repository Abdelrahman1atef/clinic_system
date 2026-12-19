import fs from 'fs';
import path from 'path';

/**
 * 079 (WP-06): the Windows installer, and the six properties the owner's first run depends on.
 *
 * `deploy/windows/install-clinic.ps1` has not run on Windows here, and this suite cannot make it: there is no Windows machine in CI. What it
 * can do is hold the properties that make the first run survivable, each as an assertion about the file, so a later edit that quietly drops
 * one fails here instead of on the clinic's machine:
 *
 *  1. it is pure ASCII - PowerShell 5.1 reads a script without a byte order mark in the ANSI code page, so a stray dash is a parse error on
 *     the machine and nothing at all here;
 *  2. it diagnoses before it writes - every machine check comes before the first write to the hosts file;
 *  3. a failure names the step, what it expected and what it got, and the exit code is the step number;
 *  4. it is safe to run twice - `--init` only when `deploy/.env` is absent, and it never writes that file itself;
 *  5. it is not destructive - no `down -v`, no volume removal, no prune, and the hosts file is copied before it is appended to;
 *  6. the strings it keys on are the strings the shell scripts print, so the trust step cannot drift into a permanent failure.
 */

const ROOT = path.resolve(__dirname, '../../..');
const INSTALLER = path.join(ROOT, 'deploy/windows/install-clinic.ps1');
const README = path.join(ROOT, 'deploy/windows/README.md');
const START = path.join(ROOT, 'deploy/local/start.sh');
const TRUST = path.join(ROOT, 'deploy/local/trust-root.sh');

const installer = fs.readFileSync(INSTALLER, 'utf8');
const readme = fs.readFileSync(README, 'utf8');

/** Index of a string, failing with the string rather than -1 when it is missing. */
const at = (haystack: string, needle: string): number => {
  const index = haystack.indexOf(needle);
  expect(index).toBeGreaterThan(-1);
  return index;
};

describe('the Windows installer is a file a person can paste and run', () => {
  it('exists, with a README beside it', () => {
    expect(fs.existsSync(INSTALLER)).toBe(true);
    expect(fs.existsSync(README)).toBe(true);
  });

  it('is pure ASCII, because PowerShell 5.1 reads it in the ANSI code page', () => {
    // The render of a document is not the only place a non-ASCII character breaks a command: a BOM-less .ps1 is decoded as the system code
    // page, so an em dash in a comment becomes a parse error on the machine and stays invisible in every editor that assumes UTF-8.
    const offending = [...installer].filter((character) => character.charCodeAt(0) > 0x7e);
    expect(offending).toEqual([]);
    const offendingReadme = [...readme].filter((character) => character.charCodeAt(0) > 0x7e);
    expect(offendingReadme).toEqual([]);
  });

  it('has a README that says the two commands, and that it needs Administrator', () => {
    expect(readme).toContain('powershell -ExecutionPolicy Bypass -File deploy\\windows\\install-clinic.ps1');
    expect(readme).toContain('install-clinic.ps1 -Clinic');
    expect(readme).toContain('Administrator');
    expect(readme).toContain('-CheckOnly');
  });

  it('references only repository paths that exist, apart from the one it creates', () => {
    // The class of defect this catches: a renamed file the installer still calls, which fails on the clinic's machine and nowhere else. Only
    // bare path strings are collected - a string with a space in it is prose (a message, a whole command), not a path argument.
    const created = new Set(['deploy/.env']);
    const referenced = new Set<string>();
    for (const match of installer.matchAll(/'deploy[\\/][^'\s]*'/g)) {
      referenced.add(match[0].slice(1, -1));
    }
    expect(referenced.size).toBeGreaterThan(3);
    const missing = [...referenced]
      .map((relative) => relative.replace(/\\/g, '/'))
      .filter((relative) => !created.has(relative))
      .filter((relative) => !fs.existsSync(path.join(ROOT, relative)));
    expect(missing).toEqual([]);
  });
});

describe('the installer diagnoses before it writes, and a failure names its step', () => {
  it('checks the machine before the first write to the hosts file', () => {
    const firstWrite = at(installer, 'Copy-Item -LiteralPath $hostsPath');
    for (const check of [
      'Win32_OperatingSystem', // the Windows build
      'HypervisorPresent', // virtualization
      'VirtualizationFirmwareEnabled',
      'wsl.exe', // WSL2
      'Get-NetTCPConnection', // ports 80 and 443
      'Get-PSDrive', // free disk
      'IsInRole', // Administrator
    ]) {
      expect(at(installer, check)).toBeLessThan(firstWrite);
    }
    // Docker Desktop's presence is part of the same diagnosis, and it is reported as absent rather than assumed present.
    expect(installer).toContain('Docker Desktop installed');
    expect(installer).toContain('https://www.docker.com/products/docker-desktop/');
  });

  it('prints the command and the pass condition at every step', () => {
    expect(installer).toContain('function Expect');
    expect(installer).toContain('function Cmd');
    // One Head per step, and a Head names the step number out of the total.
    const heads = installer.match(/^Head \d+ '/gm) ?? [];
    expect(heads).toHaveLength(9);
    expect(installer).toContain('$script:Total = 9');
  });

  it('reports a failure as the step, the expectation and what it got, and exits with the step number', () => {
    expect(installer).toContain('FAILED at step ');
    expect(installer).toContain('  expected: ');
    expect(installer).toContain('  got:      ');
    expect(installer).toContain('  log:      ');
    expect(installer).toContain('exit $Number');
  });

  it('writes everything to a log and says where it is, at the end and on a failure', () => {
    expect(installer).toContain('function Start-Log');
    expect(installer).toContain("Join-Path $env:ProgramData 'ClinicInstaller\\logs'");
    expect(installer).toContain('If something goes wrong, send this file:');
    // Every native command's output goes to the log, not only to the screen.
    expect(installer).toContain('function Invoke-Native');
    expect(installer).toContain('Add-Content -LiteralPath $script:LogFile');
  });
});

describe('the installer is safe to run more than once', () => {
  it('creates the installation only when deploy/.env is absent, and never writes that file itself', () => {
    const guard = at(installer, 'if (Test-Path -LiteralPath $envFile)');
    const init = at(installer, "' --init '");
    expect(init).toBeGreaterThan(guard);
    // One --init *invocation* in the whole script: a second one is a second way to create an installation. The flag is also printed, as the
    // command the step runs, and that is the line without -ArgList.
    const invocations = installer.split('\n').filter((line) => line.includes('-ArgList') && line.includes("' --init '"));
    expect(invocations).toHaveLength(1);
    // The file belongs to start.sh. The installer reads it and refuses to work around it.
    for (const line of installer.split('\n')) {
      if (!line.includes('deploy\\.env') && !line.includes('$envFile')) continue;
      expect(line).not.toMatch(/Set-Content|Add-Content|Out-File|WriteAllText|New-Item/);
    }
  });

  it('does not create the clinic twice, and records what it did', () => {
    expect(installer).toContain('function Read-State');
    expect(installer).toContain('function Write-State');
    expect(installer).toContain('already has an active Owner');
    expect(installer).toContain('if ($bootstrapped)');
  });

  it('adds the hosts line only when it is missing, after copying the file, and reads it back', () => {
    const copy = at(installer, 'Copy-Item -LiteralPath $hostsPath');
    const append = at(installer, "Add-Content -LiteralPath $hostsPath");
    const reread = at(installer, '$reread = @(Get-Content -LiteralPath $hostsPath)');
    expect(append).toBeGreaterThan(copy);
    expect(reread).toBeGreaterThan(append);
    // And it says how to undo what it did.
    expect(installer).toContain('to undo this later');
  });

  it('never puts the Owner password on a command line or in the log', () => {
    expect(installer).toContain('OWNER_PASSWORD_FILE');
    expect(installer).not.toContain('--owner-password');
    // The file it writes is UTF-8 without a BOM: a BOM would become the first character of the password.
    expect(installer).toContain('new-object System.Text.UTF8Encoding($false)'.replace('new-object', 'New-Object'));
  });
});

describe('the installer is not destructive', () => {
  it('removes no container, no volume, no image and no data', () => {
    for (const forbidden of [
      'down -v',
      'down --volumes',
      'volume rm',
      'volume prune',
      'system prune',
      'docker rm ',
      'docker rmi',
      'image prune',
      'git reset',
      'Remove-Item -Recurse',
      'Remove-Item -Force -Recurse',
    ]) {
      expect(installer).not.toContain(forbidden);
    }
  });

  it('stops the stack with stop, which keeps the database and the documents', () => {
    expect(installer).toContain(' stop');
    expect(readme).toContain('down` removes the containers and keeps them');
  });

  it('does not run certutil on anything it did not export itself', () => {
    const exported = at(installer, "Join-Path $script:RepoRoot 'clinic-local-ca.crt'");
    const addstore = at(installer, "'-addstore'");
    expect(addstore).toBeGreaterThan(exported);
    // The export is checked for existence and for being a file of some size before it is installed.
    expect(installer).toContain('Test-Path -LiteralPath $crt');
    expect(installer).toContain('$size -lt 100');
  });
});

describe('the installer and the shell scripts agree on the words they key on', () => {
  it('keys the certificate step on a sentence start.sh still prints', () => {
    // The installer decides "the stack is up, the certificate is the next step" from start.sh's own refusal. If either side rewords it, the
    // first Windows run stops at step 5 with a message that reads like a failure - which is what the previous attempt at this flow did.
    expect(fs.readFileSync(START, 'utf8')).toContain('does not trust yet');
    expect(installer).toContain("$up.Output -match 'not trust'");
  });

  it('keys the export step on the message trust-root.sh prints when the root is not in the store', () => {
    expect(fs.readFileSync(TRUST, 'utf8')).toContain('NOT in this machine');
    expect(installer).toContain("$up.Output -match 'NOT in this machine'");
  });

  it('runs the installation the way start.sh defines it: the mode, the profile, and the backup override only where there is a backup disk', () => {
    expect(installer).toContain("$script:Mode = 'demo'");
    expect(installer).toContain("if ($Clinic) { $script:Mode = 'clinic' }");
    expect(installer).toContain("'--profile', 'local-services'");
    // The backup override is added on the clinic path only, and start.sh does the same: it binds BACKUP_TARGET_DIR with `:?`.
    const override = installer.split('\n').filter((line) => line.includes('compose.local.yaml'));
    expect(override.length).toBe(1);
    expect(override[0]).toContain("$script:Mode -eq 'clinic'");
  });
});
