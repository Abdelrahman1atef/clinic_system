import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import os from 'os';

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

  it('decides the mode and the name inside the files step, before the hosts line that depends on the name', () => {
    // The defect: the hosts line was added for `-Name` first, and only afterwards did the installer read an existing deploy/.env and adopt
    // whatever name was there - so any other name was going to fail start.sh's hosts check, and a loopback name was refused outright.
    // The files step is 3 and the hosts step is 4: the name is decided where the installation is, and everything after reads it.
    expect(prePass).toBeGreaterThan(at(installer, "Head 3 'The installation''s own files'"));
    expect(prePass).toBeLessThan(at(installer, "Head 4 'The clinic''s name resolves on this machine'"));
    expect(prePass).toBeLessThan(at(installer, 'the line 127.0.0.1 '));
  });

  it('records which PostgreSQL the installation runs, read from the compose file rather than remembered', () => {
    // A support call that has to guess the server major guesses wrong, and the guess matters: a data volume written by 15 cannot be opened by 16, so the
    // answer is the difference between a one-line fix and a Postgres error nobody can read. Read out of `deploy/compose.yaml`, so it follows the file.
    expect(installer).toContain("$record += ('- Database: ' + $postgresNow)");
    expect(installer).toContain("'postgres:(\\d+(?:\\.\\d+)?)-alpine'");
  });

  it('refuses the e2e suite throwaway file, by its content and not by a comment', () => {
    // That file is written by the e2e suite and left behind. The comment on its first line was added to that writer later, so an older file
    // does not carry it - his own does not - and anything keyed on the comment would have adopted a throwaway stack as an installation.
    expect(body).toContain("Get-EnvValue -File $EnvFile -Key 'IMAGE_TAG'");
    expect(body).toContain("Get-EnvValue -File $EnvFile -Key 'POSTGRES_DB'");
    expect(body).toContain("$imageTag -eq 'e2e' -or $database -eq 'clinic_e2e'");
    expect(body).toContain("Fail 3 'an installation, not the e2e suite''s throwaway stack'");
    expect(body).toContain('Remove-Item');
    // It refuses before it corrects anything: the file is somebody else's, not one to rewrite.
    expect(body.indexOf('clinic_e2e')).toBeLessThan(body.indexOf("'.before-install-'"));
  });

  it('corrects a loopback CLIENT_URL instead of adopting it, keeping the file it changed', () => {
    expect(body).toContain("'.before-install-'");
    expect(body).toContain('Copy-Item -LiteralPath $EnvFile -Destination $backup -Force');
    // Byte for byte, not line by line: the file may hold a clinic's Arabic name and its own line endings.
    expect(body).toContain('[System.IO.File]::ReadAllText($EnvFile)');
    expect(body).toContain('[System.IO.File]::WriteAllText($EnvFile');
    // Only the key that carries the name, and only that key.
    expect(body).toContain('[regex]::Replace($raw,');
  });

  it('rewrites that one line in a file whose endings are CRLF, and matches the key in any case', () => {
    // The pattern the installer actually uses, run here over the shapes a Windows file comes in. The read that decides to correct is
    // case-insensitive, so a `client_url=` line reaches the rewrite; without the `i` flag it would be left as it was while the run said it had
    // been corrected. The rows below hold that.
    //
    // The other trap is .NET's alone and the rows here cannot see it: a multiline `$` matches before `\n` in .NET, so in a CRLF file
    // `[^\r\n]*$` matches nothing and the correction silently does not happen - while in JS a multiline `$` also matches before `\r`, so the
    // same pattern passes here. Probed in PowerShell 7 against a CRLF file: it failed at step 3, which is how it was found. So the absence of
    // `$` is asserted directly, below, rather than left to a table that would give it a green.
    const line = /\$updated = \[regex\]::Replace\(\$raw, '([^']+)'/.exec(installer);
    expect(line).not.toBeNull();
    const source = line![1];
    const flags = /^\(\?([a-z]+)\)/.exec(source)?.[1] ?? '';
    expect(flags).toContain('i');
    expect(flags).toContain('m');
    const pattern = new RegExp(source.replace(/^\(\?[a-z]+\)/, ''), flags);
    const rewrite = (text: string) => text.replace(pattern, 'CLIENT_URL=https://clinic.local');
    // No end anchor, and the class that stops at the line ending: that pair is what keeps the `\r` of a CRLF file. See above for why this is
    // an assertion about the pattern and not a row in the table.
    expect(source.endsWith('$')).toBe(false);
    expect(source).toContain('[^\\r\\n]*');

    expect(rewrite('NODE_ENV=production\nCLIENT_URL=http://localhost:3011\nAPP_ENV=production\n')).toBe(
      'NODE_ENV=production\nCLIENT_URL=https://clinic.local\nAPP_ENV=production\n',
    );
    // The carriage return of that line survives, and no other line ending changes: the file may be a clinic's whole configuration.
    expect(rewrite('NODE_ENV=production\r\nCLIENT_URL=http://localhost:3011\r\nAPP_ENV=production\r\n')).toBe(
      'NODE_ENV=production\r\nCLIENT_URL=https://clinic.local\r\nAPP_ENV=production\r\n',
    );
    expect(rewrite('client_url=http://localhost:3011\n')).toBe('CLIENT_URL=https://clinic.local\n');
    expect(rewrite('Client_Url=http://localhost:3011\r\n')).toBe('CLIENT_URL=https://clinic.local\r\n');
    // The pattern replaces the line whatever it holds; the guard that only a loopback value gets here is the branch above it, asserted
    // separately ('keeps a real name it finds, and never rewrites one').
  });

  it('reads the line back and fails when it is not what it just claimed to have written', () => {
    // A correction that is announced and not made is the defect this function exists to stop, so the claim is checked against the file.
    expect(body).toContain("$written = Get-EnvValue -File $EnvFile -Key 'CLIENT_URL'");
    expect(body).toContain("if ($written -ne ('https://' + $Requested))");
    expect(body).toContain('after the correction');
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

  it('asks start.sh what a loopback name is, instead of keeping a second definition of it', () => {
    // The defect: two hand-written predicates. This one accepted `127.1` and `127.0.0.1.`; start.sh's shell glob refused them, so a name
    // that passed here died at step 5. start.sh owns the rule, and this is the installer asking it - one definition, no copy to drift.
    expect(installer).toContain('function Test-LoopbackName');
    expect(installer).toContain(
      "Invoke-Native -Exe $script:Bash -ArgList @('deploy/local/start.sh', '--is-loopback', $Name)",
    );
    // Nothing of its own: no alternation pattern, no dotted quad, nowhere in the file.
    expect(installer).not.toMatch(/\(localhost\|/);
    expect(installer).not.toMatch(/127\(\\\.\\d\+\)/);
    // The authority answers for the whole family, not just the dotted quad - and the table below is run against it, not against a string.
    const start = fs.readFileSync(START, 'utf8');
    expect(start).toContain('is_loopback_name() {');
    expect(start).toContain('if is_loopback_name "$NAME"; then');
    // One definition: one case block, one glob, and every caller goes through the function.
    expect((start.match(/case "\$normalized" in/g) ?? []).length).toBe(1);
    expect((start.match(/^\s+localhost \| localhost\. \| 127\.\*/gm) ?? []).length).toBe(1);
  });

  it('fails closed when the probe cannot answer, instead of reading it as a name', () => {
    // The probe answers in three ways, not two: 0 with `loopback`, 1 with `name`, and anything else - 127 for a script that is not in the
    // checkout, 2 for a syntax error, 1 from a `cd` that failed under `set -e` - which is start.sh not having answered at all. Reading the
    // last as "a name" is a guard that passes because it could not run, and it is counted as checked. Probed with a stand-in that exits 127
    // and one that exits 3: both stop at step 3 with the probe's own words in the line; a stand-in that prints `name` and exits 1 returns
    // false, and the real script returns true for `127.1` and false for `clinic.local`.
    expect(installer).toContain("if ($answer.Code -eq 0 -and $word -eq 'loopback') { return $true }");
    expect(installer).toContain("if ($answer.Code -eq 1 -and $word -eq 'name') { return $false }");
    expect(installer).toContain("'it exited ' + $answer.Code + ' and said: \"' + $answer.Output.Trim() + '\"'");
    expect(installer).toContain('is unchecked');
    // A missing Git Bash is the same case, not a quiet `false`.
    expect(installer).not.toContain("if ($script:Bash -eq '') { return $false }");
    expect(installer).toContain('Git Bash was not found, so the rule that refuses a loopback name could not be asked');
    // And the -Name guard, which runs before anything is written, fails at its own step rather than step 3's.
    expect(installer).toContain('Test-LoopbackName -Name $Requested -Step 1');
  });

  it('reads the answer word out of the output, not the whole of it and not the last line of it', () => {
    // `Invoke-Native` merges stderr into stdout, and Git Bash warns on stderr as a matter of routine - a `LANG`/`LC_ALL` naming a locale that is
    // not installed is the common one. A correct answer therefore arrives as two lines. It is not the last of them either: PowerShell emits a
    // native command's stderr after its stdout when the two are merged, so the warning lands at the end. Probed in PowerShell 7 - a stand-in
    // that warns and then answers `loopback` returned true with the warning last, one that warns and answers `name` returned false, and one that
    // warns and exits 0 without an answer fails at step 3 with the warning in the line.
    //
    // These are textual pins, like the two above: PowerShell is not available here or in CI, so the suite holds the shape and the probes above
    // were run by hand. They are not a behavioural proof.
    expect(installer).toContain("foreach ($line in ($answer.Output -split '\\r?\\n'))");
    expect(installer).toContain("if ($trimmed -eq 'loopback' -or $trimmed -eq 'name') { $word = $trimmed }");
    expect(installer).not.toContain('$spoken[-1]');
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

describe('one definition of a name a clinic cannot be served on', () => {
  /**
   * The reviewer's table, and the answer is start.sh's, not a copy of it: every row below is run through the script the installer asks. The
   * inputs are the ones where a regular expression and a shell glob part company - `127.1` and `127.0.0.1.` are covered by `127.*` and not
   * by a dotted-quad pattern, `LOCALHOST` and `localhost.` are the same host in another spelling, `::ffff:127.0.0.1` is that address mapped
   * into IPv6, and `0.0.0.0` is not an address a browser can open a clinic at. The last three rows are real names and must stay names:
   * `localhost.example.com` is the near-miss a substring check would get wrong.
   */
  const TABLE: Array<[string, boolean]> = [
    ['localhost', true],
    ['LOCALHOST', true],
    ['localhost.', true],
    ['127.0.0.1', true],
    ['127.1', true],
    ['127.0.0.1.', true],
    ['::1', true],
    ['[::1]', true],
    ['0.0.0.0', true],
    ['::ffff:127.0.0.1', true],
    ['clinic.local', false],
    ['nour.example.com', false],
    ['localhost.example.com', false],
  ];

  it.each(TABLE)('start.sh gives %s the verdict %s', (name, loopback) => {
    const result = spawnSync('sh', [START, '--is-loopback', name], { encoding: 'utf8' });
    expect({ code: result.status, out: (result.stdout ?? '').trim() }).toEqual({
      code: loopback ? 0 : 1,
      out: loopback ? 'loopback' : 'name',
    });
  });

  it('answers without reading, writing or starting anything', () => {
    // It is called by an installer that has not written a byte yet, on a machine that may have no stack at all: a probe that needed
    // `deploy/.env` or Docker would be a new way for the first step to fail.
    const result = spawnSync('sh', [START, '--is-loopback', 'clinic.local'], {
      encoding: 'utf8',
      cwd: os.tmpdir(),
    });
    expect(result.status).toBe(1);
    expect((result.stdout ?? '').trim()).toBe('name');
    expect(result.stderr ?? '').toBe('');
  });

  it('refuses the name at the step that needs it, and names the value it refused', () => {
    // The message is what a clinic's installer says instead of proceeding: the check that used to be a second pattern is the one that
    // produced this line, so the two cannot disagree about `127.1`.
    const start = fs.readFileSync(START, 'utf8');
    expect(start).toContain('is a loopback address and the API refuses it');
    expect(start).toContain('if is_loopback_name "$NAME"; then');
  });
});
