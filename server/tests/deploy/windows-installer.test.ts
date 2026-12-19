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
    expect(heads).toHaveLength(10);
    expect(installer).toContain('$script:Total = 10');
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

describe('the wizard asks for the clinic, and the names never cross a command line', () => {
  it('asks for the English name, the Arabic name and the Owner e-mail, and keeps a default in brackets', () => {
    expect(installer).toContain("-Question 'clinic name in English' -Default $orgName -Required");
    expect(installer).toContain("-Question 'clinic name in Arabic, if it has one'");
    expect(installer).toContain("-Question 'Owner e-mail' -Default $ownerEmail -Required");
    // A clinic installation has no defaults to press Enter through: its name and its Owner's address are the real ones.
    expect(installer).toContain('if ($script:Mode -eq \'clinic\') {');
    expect(installer).toContain('$ownerEmail = \'\'');
    // The country is a parameter, and the CLI derives the time zone and the currency from it rather than from a default of its own.
    expect(installer).toContain("[string]$Country = 'EG'");
    expect(installer).toContain('country = $Country');
  });

  it('never passes a name or an e-mail as a command-line argument', () => {
    // The reason the arguments file exists: a command line crosses the console code page, the Docker CLI and `docker compose exec` before
    // the name reaches the process that writes it down. The flags are still accepted by the CLI; the installer does not use them.
    expect(installer).not.toContain('--org-name');
    expect(installer).not.toContain('--owner-email');
    // Two calls to the CLI - the check and the creation - each printed once as the command and run once, and both take their arguments
    // from the file.
    expect((installer.match(/dist\/cli\/bootstrap\.js/g) ?? []).length).toBe(4);
    expect(installer).toContain("'--check-args'");
    expect(installer).toContain("'-e', 'BOOTSTRAP_ARGS_FILE=/tmp/bootstrap-args.json', '-e', 'OWNER_PASSWORD_FILE=/tmp/owner-password'");
  });

  it('writes the arguments file as UTF-8 with no byte order mark, and removes it afterwards', () => {
    const writes = installer.split('\n').filter((line) => line.includes('WriteAllText') && line.includes('UTF8Encoding($false)'));
    // One for the arguments, one for the password, one for the installation record, and one for the deploy/.env a loopback name is
    // corrected in - all four rewritten without a BOM, because every reader of them parses text rather than tolerating a marker.
    expect(writes.length).toBe(4);
    expect(installer).toContain('Remove-Item -LiteralPath $argsFile');
    expect(installer).toContain('Remove-Item -LiteralPath $passwordFile');
  });

  it('checks that what reached the container is what was typed, in hex, before anything is created', () => {
    const check = at(installer, "'--check-args'");
    const create = at(installer, "'BOOTSTRAP_ARGS_FILE=/tmp/bootstrap-args.json', '-e', 'OWNER_PASSWORD_FILE=/tmp/owner-password'");
    expect(check).toBeLessThan(create);
    expect(installer).toContain('function Get-Utf8Hex');
    // A comparison that fails names both sides, in the only form no code page can change.
    expect(installer).toContain('the names that reached the container to be the ones you typed');
    expect(installer).toContain('$parsed.orgNameArHex -ne (Get-Utf8Hex $orgNameAr)');
    // And the CLI has to answer it: the flag and the variable are one contract between two files.
    const cli = fs.readFileSync(path.join(ROOT, 'server/src/cli/bootstrap.ts'), 'utf8');
    expect(cli).toContain("'--check-args'");
    expect(cli).toContain('BOOTSTRAP_ARGS_FILE');
    expect(cli).toContain('orgNameArHex');
  });
});

describe('the installation is decided once, before anything depends on it', () => {
  const body = installer.slice(installer.indexOf('function Resolve-Installation'), installer.indexOf('function Find-Docker'));
  const prePass = at(installer, 'Resolve-Installation -EnvFile $envFile -Requested $Name');

  it('decides the mode and the name before the hosts line, which depends on the name', () => {
    // The defect: step 3 added the hosts line for `-Name`, and step 4 then adopted whatever name an existing deploy/.env carried - so any
    // other name was going to fail start.sh's hosts check, and a loopback name was refused outright by start.sh.
    expect(prePass).toBeLessThan(at(installer, "Head 3 'The clinic''s name resolves on this machine'"));
    expect(prePass).toBeLessThan(at(installer, 'the line 127.0.0.1 '));
  });

  it('corrects a loopback CLIENT_URL instead of adopting it, keeping the file it changed', () => {
    expect(body).toContain("(localhost|127(\\.\\d+){3}|\\[?::1\\]?)");
    expect(body).toContain("'.before-install-'");
    expect(body).toContain('Copy-Item -LiteralPath $EnvFile -Destination $backup -Force');
    // Byte for byte, not line by line: the file may hold a clinic's Arabic name and its own line endings.
    expect(body).toContain('[System.IO.File]::ReadAllText($EnvFile)');
    expect(body).toContain('[System.IO.File]::WriteAllText($EnvFile');
    // Only the key that carries the name, and only that key.
    expect(body).toContain("'(?m)^CLIENT_URL=.*$'");
  });

  it('parses the host out of a bracketed IPv6 address as well', () => {
    // `https://[::1]:443` split on the first colon gives `[`, which is not a name and not a loopback either.
    expect(body).toContain("-match '^\\[([^\\]]+)\\]'");
  });

  it('keeps a real name it finds, and never rewrites one', () => {
    // A non-loopback name is adopted as it stands; the copy is only made on the correction path.
    const correction = body.slice(body.indexOf('if ($name -match'), body.indexOf('$resolved.Name = $name'));
    expect(correction).toContain('Copy-Item');
    expect(correction).toContain('return $resolved');
  });

  it('refuses to hand start.sh a loopback name, whatever was decided above', () => {
    expect(installer).toContain("Fail 3 'the clinic''s address not to be a loopback address'");
    expect(at(installer, "Fail 3 'the clinic''s address not to be a loopback address'")).toBeLessThan(
      at(installer, "Head 5 'The stack comes up'"),
    );
    // And a -Name that is itself a loopback is refused at the machine step, before anything is written.
    expect(installer).toContain("Fail 1 'the clinic''s own name, not a loopback address'");
  });

  it('no longer adopts the name inside step 4', () => {
    // The line that caused his run: step 4 reassigning the name after step 3 had used the other one.
    expect(installer).not.toContain('$Name = $hostPart');
    expect(installer).toContain('using the installation that is already here');
  });
});

describe('every flag the installer passes is a flag the script parses', () => {
  const start = fs.readFileSync(START, 'utf8');

  it('names only modes start.sh knows', () => {
    // The defect this guards: the installer passed `--clinic`, start.sh did not know it, the loop broke on it, and the flag was read as the
    // clinic's name - so `--init` never ran and the installer blamed the script for a file it never asked for.
    for (const flag of ['--init', '--demo', '--clinic']) expect(start).toContain(flag + ')');
    expect(installer).toContain("$script:Mode = 'demo'");
    expect(installer).toContain("if ($Clinic) { $script:Mode = 'clinic' }");
    // And start.sh refuses anything else rather than reading it as the name.
    expect(start).toContain('is not a flag this script knows');
  });

  it('says which of the two installations it is asking for, on every call', () => {
    // Both calls - the installation and the verification - name the mode; a call that leaves it out would silently mean "clinic".
    const calls = installer.split('\n').filter((line) => line.includes("' --' + $script:Mode"));
    expect(calls.length).toBeGreaterThanOrEqual(3);
  });

  it('carries the log path the caller asked for through elevation', () => {
    // The elevated window is the only one that installs, so a -LogPath dropped there is a path nobody gets.
    expect(installer).toContain("if ($LogPath -ne '') { $relaunch += @('-LogPath'");
  });

  it('gives a clinic installation the same four answers as a demo, with nothing to press Enter through', () => {
    expect(installer).toContain("[string]$Country = 'EG'");
    expect(installer).toContain("[string]$Currency = ''");
    expect(installer).toContain("[string]$Timezone = ''");
    expect(installer).toContain("$arguments['currency'] = $Currency");
    expect(installer).toContain("$arguments['timezone'] = $Timezone");
    // The country, time zone and currency that will be used are printed from what the container parsed, before the clinic is created.
    expect(installer).toContain("'  country ' + $parsed.country + ', time zone ' + $parsed.timezone + ', currency ' + $parsed.currency");
  });

  it('says -CheckOnly writes one file, because it does', () => {
    expect(installer).toContain('The only file it wrote is the log above.');
    expect(readme.replace(/\s+/g, ' ')).toContain('It writes one file - its own log');
    // and the claim it replaced is gone
    expect(readme).not.toContain('`-CheckOnly` writes nothing');
  });
});

describe('the documents and the printed text say what the code now does', () => {
  // A claim that outlives the fix is the same defect as the claim that started it: every one of these used to say an update was "run this
  // again" while `up -d` kept the previous release's images. The code now builds; these are the places the promise is written down.
  const local = fs.readFileSync(path.join(ROOT, 'deploy/local/README.md'), 'utf8');

  it('the installer prints that every run builds, and what that makes a later run', () => {
    expect(installer).toContain('this builds the images from this checkout on every run');
    expect(installer).toContain('that is what makes running this again the update');
  });

  it('the installation record says an update rebuilds the images', () => {
    expect(installer).toContain('it rebuilds the images');
    expect(installer).toContain('from that checkout, restarts the containers, applies the migrations');
  });

  it('the installer README says the same, in the place a person looks for it', () => {
    expect(readme).toContain('it rebuilds the images from that checkout');
    // Wrapped prose: the claim, not the line break it happens to fall on.
    expect(local.replace(/\s+/g, ' ')).toContain('A build with nothing changed is a cache hit');
  });

  it('the run sheet says every run builds, next to the command it describes', () => {
    expect(local).toContain('**Every run builds the images from this checkout**');
    expect(local).toContain('after `compose build`');
  });
});

describe('the state report behind -CheckOnly, for a feedback round', () => {
  it('reports an existing installation instead of stopping at the machine checks', () => {
    expect(installer).toContain('Show-InstallationState -EnvFile');
    expect(installer).toContain('The clinic is running and answers /health/ready.');
    // A machine with no installation still gets the machine checks and nothing else.
    expect(installer).toContain('There is no installation on this machine yet.');
  });

  it('reads and changes nothing: no write, no start, no stop', () => {
    const body = installer.slice(installer.indexOf('function Show-InstallationState'), installer.indexOf('# ---- Administrator'));
    expect(body.length).toBeGreaterThan(500);
    for (const mutating of [
      'Set-Content',
      'Add-Content',
      'Out-File',
      'New-Item',
      'Register-ScheduledTask',
      'Start-Process',
      'Remove-Item',
      'WriteAllText',
      "' up '",
      "'stop'",
    ]) {
      expect(body).not.toContain(mutating);
    }
    // And it asks the things a feedback round needs answered.
    for (const reading of ['info --format', "'compose'", "'ps'", '/health/ready', 'Get-ScheduledTask', 'installation-record.md']) {
      expect(body).toContain(reading);
    }
  });
});

describe('the clinic comes back after a reboot, and the installation has a record', () => {
  const boot = fs.readFileSync(path.join(ROOT, 'deploy/windows/start-clinic.ps1'), 'utf8');

  it('registers a start-up task, idempotently, and reads it back', () => {
    expect(installer).toContain('Register-ScheduledTask');
    // -Force is what makes a second run replace the task instead of failing on it.
    expect(installer).toContain('-Force');
    // A registration that is only announced is the same defect as a hosts line that is only announced.
    expect(installer).toContain('Get-ScheduledTask -TaskName $taskName');
    expect(installer).toContain('New-ScheduledTaskTrigger -AtLogOn');
  });

  it('the start-up script waits for /health/ready within a bound, and removes nothing', () => {
    expect(boot).toContain('/health/ready');
    expect(boot).toContain('[int]$TimeoutSeconds = 600');
    expect(boot).toContain('$deadline = (Get-Date).AddSeconds($TimeoutSeconds)');
    // It starts what is missing and leaves what is running alone: `up -d` with the services named, never `down`, never a volume.
    expect(boot).toContain("'up', '-d'");
    // The tokens, not the words: the script's own comment says "no `down`, no volume removal", and a scan that reads prose would pass a
    // script that also did it.
    for (const forbidden of ["'down'", 'down -v', 'volume rm', 'volume prune', 'system prune', 'Remove-Item -Recurse']) {
      expect(boot).not.toContain(forbidden);
    }
    // Docker Desktop has no service mode for Linux containers: the script says so rather than pretending a signed-out machine recovers.
    expect(boot).toContain('signed in');
    expect(installer).toContain('automatic sign-in');
  });

  it('writes an installation record that answers what a replacement machine needs', () => {
    expect(installer).toContain("Join-Path $env:ProgramData 'ClinicInstaller\\installation-record.md'");
    // The six things the record has to carry, each as its own line of the file it writes.
    for (const required of [
      '## What is here',
      '## Backups',
      '## Coming back after a reboot',
      '## Updates',
      '## Undoing the hosts line',
      '## A replacement machine',
    ]) {
      expect(installer).toContain(required);
    }
    // Version installed, the key media, the backup disk, and that updates are manual.
    expect(installer).toContain('- Version installed: ');
    expect(installer).toContain('- The backup key is on: ');
    expect(installer).toContain('- The backup target is: ');
    expect(installer).toContain('**Manual.** There is no auto-update.');
    expect(installer).toContain('127.0.0.1 ');
  });

  it('keeps both new files pure ASCII as well', () => {
    expect([...boot].filter((character) => character.charCodeAt(0) > 0x7e)).toEqual([]);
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
    // Every place it is added is inside a clinic-only branch - the installation's own compose calls, the bootstrap's, and the state report's.
    const override = installer.split('\n').filter((line) => line.includes('compose.local.yaml'));
    expect(override.length).toBeGreaterThan(0);
    for (const line of override) expect(line).toMatch(/\$(script:Mode|mode) -eq 'clinic'/);
  });
});
