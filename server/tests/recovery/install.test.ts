/**
 * 079 (WP-06): the two PowerShell scripts, as files.
 *
 * They cannot run here (there is no Windows machine and no PowerShell in this environment), so what is asserted is the part a later edit could quietly
 * break and this suite can actually see: the encoding and version a clinic's machine needs, the service definition's shape, the assertions the proof
 * makes, and that neither of them reaches for Docker. Everything they *do* is asserted on `windows-latest` by `.github/workflows/windows-recovery.yml`,
 * which is the only place that can.
 */

import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '../../..');
const INSTALL = path.join(ROOT, 'deploy/windows/recovery/install-recovery-service.ps1');
const PROVE = path.join(ROOT, 'deploy/windows/recovery/prove-recovery.ps1');
const WORKFLOW = path.join(ROOT, '.github/workflows/windows-recovery.yml');

const install = fs.readFileSync(INSTALL, 'utf8');
const prove = fs.readFileSync(PROVE, 'utf8');
const workflow = fs.readFileSync(WORKFLOW, 'utf8');

/**
 * The scripts' executable lines: the comments explain, they do not run. Both the `#` lines and the `<# ... #>` block are dropped - the block comment
 * is where each script says it needs no Docker, and a check that banned the word would be a check on the prose rather than on the program.
 */
const code = (text: string): string => {
  const withoutBlocks = text.replace(/<#[\s\S]*?#>/g, '');
  return withoutBlocks
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n');
};

describe('the recovery scripts a clinic runs', () => {
  it('are pure ASCII and declare the PowerShell a clinic has', () => {
    for (const script of [install, prove]) {
      expect([...script].every((character) => character.charCodeAt(0) < 128)).toBe(true);
      expect(script.startsWith('#Requires -Version 5.1')).toBe(true);
    }
  });

  it('never run Docker, because the native installation is the point', () => {
    // The word may appear in a sentence an operator reads (the age version is pinned because the Docker image's `age` must read the same keys); what
    // must not appear is a way to invoke it.
    for (const script of [code(install).toLowerCase(), code(prove).toLowerCase()]) {
      for (const invocation of ['docker.exe', 'docker run', 'docker compose', 'docker-compose', '& docker', 'compose up']) {
        expect(script).not.toContain(invocation);
      }
    }
  });

  it('put the heartbeat where the API can read it, under Recovery and not Logs', () => {
    // A service that can rewrite the record of when it last backed up in a directory it already writes can hide its own failure.
    // #956: and inside `published`, the one directory under Recovery the API is granted read on - at the root of Recovery the API opens a file it has
    // no right to, reports the backup as `unreadable` on every installation, and nothing in the run says why.
    expect(code(install)).toContain("$heartbeat = Join-Path $publishedDir 'backup-heartbeat'");
    expect(code(install)).toContain("Set-DotEnvValue -Path $envFile -Key 'BACKUP_HEARTBEAT_FILE'");
    // And the grant that makes that true has to exist. The installer printed these two grants for months and never applied them: `Recovery` is
    // closed to the API and everything inside it inherits that, so the status document, the backup index and the heartbeat were all unreadable, and
    // a restore request could not be published at all. A test that only read the sentence above would have passed through every one of those.
    expect(code(install)).toContain('Add-DirectoryAcl -Path $publishedDir -Grant $apiRead');
    expect(code(install)).toContain('Add-DirectoryAcl -Path $requestsDir -Grant $apiWrite');
    // The shape, not the variable name: the loop variable is `$apiAccount` now, and a test that pins the name breaks on a rename that changes nothing
    // about where the heartbeat is read. What matters is that the grant is built per account and applied to these two directories.
    expect(code(install)).toMatch(/\$apiRead \+= \(\$\w+ \+ ':\(OI\)\(CI\)R'\)/);
    expect(code(install)).toMatch(/\$apiWrite \+= \(\$\w+ \+ ':\(OI\)\(CI\)M'\)/);
  });

  it('correct the installation the stack left, and refuse to invent one', () => {
    // It needs the .env native-stack.ps1 wrote through start.sh; creating one here would be a second place deciding the installation's secrets.
    expect(code(install)).toContain("if (-not (Test-Path -LiteralPath $envFile))");
    expect(code(install)).toContain("Fail 2 'the installation .env to exist'");
  });

  it('registers the service before it grants anything to its account', () => {
    // The reviewer's finding: `icacls` cannot map a virtual account that does not exist yet, so granting in step 1 failed on a clean machine and then
    // worked on the second run, which reads as flakiness rather than as a bug. The order is the fix, so the order is what is asserted.
    const installAt = install.indexOf("$install = Invoke-Native -Exe $serviceExe -ArgList @('install')");
    const firstGrantAt = install.indexOf('Set-DirectoryAcl -Path $recoveryDir');
    expect(installAt).toBeGreaterThan(-1);
    expect(firstGrantAt).toBeGreaterThan(-1);
    expect(installAt).toBeLessThan(firstGrantAt);
  });

  it('names the installing account, because a non-elevated token cannot use Administrators', () => {
    // A process started from a non-elevated shell carries a token in which BUILTIN\Administrators is deny-only, so an ACL of Administrators and SYSTEM
    // reads as "no access" to the person doing the install - and to that same person later running `clinic-recovery status`, which reads Recovery and
    // Configuration. The installer hit this; this is the same fix in the same place.
    expect(code(install)).toContain('$installerName = $env:USERDOMAIN');
    expect(code(install)).toContain('if ($installerAccount -ne \'\') { $ownGrants += ($installerAccount');
    // Resolved before it is granted: an account that cannot be translated would fail icacls and stop the install over a grant nobody needed.
    expect(code(install)).toContain('Translate([System.Security.Principal.SecurityIdentifier])');
  });

  it('gives the same grants to the directories that were already there, without taking the API\'s away', () => {
    // Run 51990207825, stage 7: the service could create a directory in `Recovery` and could not create one inside `Recovery\restore`, which it had made
    // itself on a run before the grant - `running as Unknown+User; destination is drwxr-xr-x ... 20261226t184349z-documents`. A grant reaches children
    // created after it, so a directory that already existed kept the ACL it inherited then. The installer now walks what is there.
    expect(code(install)).toContain('function Add-DirectoryAcl');
    expect(code(install)).toContain("foreach ($existing in @(Get-ChildItem -LiteralPath $recoveryDir -Directory -ErrorAction SilentlyContinue)) {");
    expect(code(install)).toContain('Add-DirectoryAcl -Path $existing.FullName -Grant $ownGrants');
    // Additive, not a replace: `Recovery\published` and `Recovery\requests` carry the API's and the worker's grants, and `Set-DirectoryAcl` would take
    // them away. `/grant:r` replaces only the named principals' entries.
    const add = code(install).slice(code(install).indexOf('function Add-DirectoryAcl'), code(install).indexOf('function Get-DotEnvValue'));
    expect(add).toContain("'/grant:r'");
    expect(add).not.toContain('/inheritance:r');
  });

  it('gives the recovery account the backup target with inheritance, so it can replace what it wrote', () => {
    // Run 51965026249, stage 3: rclone wrote `<name>.age.partial` into the target and could not rename it over `<name>.age` - "Access is denied" -
    // because the target carried the account's permission at the top level only. The first backup of a document succeeded and every later one failed,
    // which on a clinic is a green install and a red nightly run from the second night onward. The grant has to inherit down the tree, and it has to
    // be given when the disk is attached: attaching it later leaves the account without the right, and the failure then surfaces at the first backup,
    // where it reads as a backup problem instead of an install one.
    expect(code(install)).toContain('$targetGrants = @(($ADMINS + \':(OI)(CI)F\'), ($SYSTEM + \':(OI)(CI)F\'))');
    expect(code(install)).toContain("foreach ($granted in $RecoveryAccounts) { $targetGrants += ($granted + ':(OI)(CI)F') }");
    expect(code(install)).toContain('Set-DirectoryAcl -Path $TargetDir -Grant $targetGrants');
    expect(code(install)).toContain("Fail 4 'the backup target to be there when the service is installed'");
    // And the proof must not grant it a second time. A fixture that grants what the installer does not is a fixture that passes while the clinic
    // fails - which is exactly the shape of the bug this case is about, so the leg's own grants stay limited to the key media in stage 1.
    expect(code(prove)).not.toContain('Set-DirectoryAcl');
    expect(code(prove)).not.toContain("$TargetDir, '/grant'");
  });

  it('gives the recovery account what it needs and no more', () => {
    // Its own two directories: it writes them and nobody else does.
    expect(code(install)).toContain('Set-DirectoryAcl -Path $recoveryDir');
    expect(code(install)).toContain('Set-DirectoryAcl -Path $backupsDir');
    // **And the three it shares, through the repair path rather than a set of its own.** `Logs`, `Configuration` and `Uploads` carry the API's and the
    // worker's grants as well, and this script used to replace all three - which is how a clinic lost its uploads: the set it wrote named no `clinic-api`
    // at all. Writing a set here is the defect, so the assertions are that it hands the directories to `Repair-ServicePermissions` and writes no set of
    // its own for them. **Do not restore the old assertions to make this pass** - that puts the defect back.
    expect(code(install)).toContain('Repair-ServicePermissions -DataRoot $DataRoot');
    expect(code(install)).not.toContain('Set-DirectoryAcl -Path $logsDir');
    expect(code(install)).not.toContain('Set-DirectoryAcl -Path $configurationDir');
    expect(code(install)).not.toContain('Set-DirectoryAcl -Path $uploadsDir');
    // The boundary itself - the recovery account reads the uploads and must not write them - is `deploy/windows/setup/test-instance-acl.ps1`'s to hold,
    // because that is where the set is written now, and it is asserted there rather than inferred from this script's absence of a line.
  });

  it('give the service the roots it was installed with, so the shell it runs finds the backup tools', () => {
    // The service was registered with `run --bundle-root` and nothing else, so `loadConfig` defaulted the installation to Program Files: the shell got
    // a PATH with no `age.exe` and no `rclone.exe`, and the first backup failed inside `backup.sh` after the dump had already been taken.
    expect(code(install)).toContain(
      '<arguments>"$cli" run --bundle-root "$BundleRoot" --install-root "$InstallRoot" --data-root "$DataRoot"</arguments>',
    );
  });

  it('stage the supervisor and its definition before unregistering an existing service', () => {
    // An upgrade keeps this registration on purpose and electron-builder's own uninstaller then moves the installation's files out of $INSTDIR, so both
    // the executable and its `.xml` are gone by the time this step runs. Unregistering first failed twice for that reason: the missing executable was
    // "not recognized as the name of a cmdlet", and a staged copy with no definition beside it made WinSW answer `Unable to locate
    // clinic-recovery.[xml|yml] file within executable directory` - a WinSW executable cannot run any command without its definition, `uninstall`
    // included. Copy, then definition, then unregister, then register: the order `native-stack.ps1` already uses for the two Node services.
    const codeText = code(install);
    const stagedAt = codeText.indexOf('Copy-Item -LiteralPath $WinSwPath -Destination $serviceExe');
    const definedAt = codeText.indexOf('[System.IO.File]::WriteAllText($serviceXml');
    const unregisterAt = codeText.indexOf("Invoke-Native -Exe $serviceExe -ArgList @('uninstall')");
    const registerAt = codeText.indexOf("Invoke-Native -Exe $serviceExe -ArgList @('install')");
    expect(stagedAt).toBeGreaterThan(-1);
    expect(definedAt).toBeGreaterThan(stagedAt);
    expect(unregisterAt).toBeGreaterThan(definedAt);
    expect(registerAt).toBeGreaterThan(unregisterAt);
  });

  it('install WinSW as one copy named after the service, with a bounded restart policy', () => {
    expect(code(install)).toContain('Copy-Item -LiteralPath $WinSwPath -Destination $serviceExe');
    expect(install).toContain('<id>clinic-recovery</id>');
    // Two restarts and then stop: a service that restarts forever is a failure nobody sees.
    expect(install).toContain('<onfailure action="restart" delay="10 sec"/>');
    expect(install).toContain('<onfailure action="restart" delay="30 sec"/>');
    expect(install).toContain('<onfailure action="none"/>');
    expect(install).toContain('<resetfailure>1 hour</resetfailure>');
    expect(install).toContain('<stoptimeout>30 sec</stoptimeout>');
  });

  it('waits for the service to be running instead of reading the SCM once', () => {
    // The runner caught this: `Start-Service` and WinSW's `start` both return while the status is still `StartPending`, so the installer read
    // `Get-Service` once, saw StartPending, and exited 5 with a working service behind it. A state announced before it is established is worse on a
    // clinic's machine than in CI, because the person installing it has nothing to compare against.
    expect(code(install)).toContain('function Wait-ServiceState');
    expect(code(install)).toContain('$waited = Wait-ServiceState -Name');
    // StartPending is a wait, never a verdict: the only statuses that end the poll are Running and Stopped.
    expect(code(install)).not.toContain("Status -ne 'Running'");
    expect(code(install)).toContain("if ($waited.State -eq 'Stopped')");
    expect(code(install)).toContain("if ($last -eq 'Running')");
    expect(code(install)).toContain("if ($last -eq 'Stopped')");
    // A failure shows what it observed and the service's own log, rather than a bare "not running".
    expect(code(install)).toContain("('the last status was ' + $waited.State)");
    expect(code(install)).toContain('Get-LogTail -Directory $logsDir');
    expect(code(install)).toContain('function Get-LogTail');
    // The behaviour itself is a PowerShell case, run by the workflow, because a text assertion about a loop is not a test of the loop.
    expect(workflow).toContain('test-wait-service.ps1');
  });

  it('builds every CLI call with the command first, as a parameter rather than an array position', () => {
    // The runner caught `node <cli> --bundle-root <path> once`, which the CLI refuses because it reads argv[0] as the command - while the service
    // definition, which writes `run --bundle-root`, worked. The command is now its own parameter, so there is no position left for a flag to take.
    expect(code(prove)).toContain('param([string]$Command, [string[]]$ArgList = @())');
    // Every call carries the roots as well as the bundle: the CLI defaults the installation to `C:\Program Files\Kelancare`, so a proof against an
    // installation anywhere else ran the shell with no `age.exe` on its PATH and failed at the first backup instead of at the setup that was wrong.
    expect(code(prove)).toContain("@($cli, $Command, '--bundle-root', $BundleRoot, '--install-root', $InstallRoot, '--data-root', $DataRoot)");
    // Every call names a command, and none of them smuggles one in through the flags.
    const calls = [...code(prove).matchAll(/Invoke-Recovery -Command '([a-z-]+)'/g)].map((match) => match[1]);
    expect(calls.length).toBeGreaterThan(3);
    for (const command of calls) expect(['once', 'check-key', 'rehearse', 'status']).toContain(command);
    expect(code(prove)).not.toContain('Invoke-Recovery -ArgList');
    // The behaviour is a PowerShell case, run by the workflow against the real parser, because a text assertion is not a test of an order.
    expect(workflow).toContain('test-cli-order.ps1');
  });

  it('prove the failure a clinic never notices by itself: the disk that is gone, and comes back with its data', () => {
    // The disk is moved aside, not deleted: a detached disk returns with its contents, and deleting the directory deleted the dump and manifest that steps
    // 5 and 6 then open - so the proof failed its own later steps by removing their evidence.
    expect(code(prove)).toContain('Move-Item -LiteralPath $TargetDir -Destination $targetAside -Force');
    expect(code(prove)).toContain('Move-Item -LiteralPath $targetAside -Destination $TargetDir -Force');
    expect(code(prove)).toContain("Fail 4 'the dump to be on the disk when it comes back'");
    expect(code(prove)).not.toContain('Remove-Item -LiteralPath $TargetDir -Recurse -Force');
    expect(code(prove)).toContain("$failedBeat.reason -ne 'backup-target'");
    expect(code(prove)).toContain("$blocked.Json.verdict -ne 'blocked'");
    expect(code(prove)).toContain("$failing.Code -eq 0");
  });

  it('prove the backup is real: an encrypted dump, a manifest and a verified restore', () => {
    expect(code(prove)).toContain("-Filter '*.dump.age'");
    expect(code(prove)).toContain("-Filter '*.manifest.json.age'");
    expect(code(prove)).toContain("Invoke-Recovery -Command 'rehearse'");
    expect(code(prove)).toContain('\\*\\*Result: PASSED\\*\\*');
  });

  it('prove the key media is off the machine, and say which installer step is missing when it is', () => {
    expect(code(prove)).toContain("Join-Path $hostBin 'age-keygen.exe'");
    expect(code(prove)).toContain("Join-Path $hostBin 'rclone.exe'");
    expect(code(prove)).toContain('It is not this script');
    expect(code(prove)).toContain('the key media to be outside the installation');
  });

  it('leave nothing behind: no scratch database, no decrypted workspace', () => {
    expect(code(prove)).toContain("LIKE 'clinic_rehearsal_%'");
    expect(code(prove)).toContain("Where-Object { $_.Name -like 'rehearsal-*' }");
  });

  it('ask the database whether a scratch database is left, and fail if it cannot ask', () => {
    // The check this guards could not fail for one revision: the psql path in the script held a literal backspace (`..\pgsql<BS>in\psql.exe`), the call
    // threw, and the `catch` turned "psql is not there" into "there is no scratch database left behind". The path is asserted before use and a psql that
    // cannot answer is a `Fail`, because a check that cannot run is not a pass. It is step 8's, because the restore leg added a stage in front of it.
    expect(code(prove)).toContain("Join-Path $hostBin '..\\pgsql\\bin\\psql.exe'");
    expect(code(prove)).toContain("if (-not (Test-Path -LiteralPath $psqlExe))");
    expect(code(prove)).toContain("Fail 8 'psql.exe to ask the database about scratch databases'");
    expect(code(prove)).toContain("Fail 8 'the database to answer whether a scratch database is left'");
  });

  it('assert the service is stopped, rather than printing whatever state it is in', () => {
    // `Say ('clinic-recovery: ' + $stopped.Status)` passed for a service that never stopped and for one that was not there at all, because both print
    // an empty string. The step's claim is that the machine is at rest before the clean-up assertions run.
    expect(code(prove)).toContain("Fail 8 'the service to be stopped'");
    expect(code(prove)).toContain('for ($attempt = 0; $attempt -lt 30; $attempt++)');
    expect(code(prove)).not.toContain("Say ('    clinic-recovery: ' + $stopped.Status)");
  });

  it('look for a rehearsal workspace where the rehearsal actually writes one', () => {
    // The scan looked in `Recovery` while `rehearsal.ts` creates `Recovery\rehearsals\rehearsal-<random>` with `mkdtempSync`, so it could not have found a
    // workspace even when one was there. A check that looks in the wrong directory passes for the same reason one that cannot run does.
    const rehearsal = fs.readFileSync(path.join(ROOT, 'server/src/recovery/rehearsal.ts'), 'utf8');
    expect(rehearsal).toContain("fs.mkdtempSync(path.join(deps.config.rehearsalDir, 'rehearsal-'))");
    expect(code(prove)).toContain("$rehearsalDir = Join-Path $recoveryDir 'rehearsals'");
    expect(code(prove)).toContain("Get-ChildItem -LiteralPath $rehearsalDir -Directory -ErrorAction Stop");
    expect(code(prove)).toContain("Fail 8 'the rehearsal directory to exist'");
    expect(code(prove)).toContain("Fail 8 'the rehearsal directory to be searchable for a workspace'");
  });

  it('test every value a silenced error produces, immediately', () => {
    // `-ErrorAction SilentlyContinue` is allowed only where the nothing it can return is itself the finding: a service that is not there, a state that
    // never reached Stopped. Anywhere else it is a check that passes because it could not look - the key scan and the workspace scan were both that.
    const lines = code(prove).split('\n');
    const silenced = lines
      .map((line, index) => ({ line, index }))
      .filter((entry) => entry.line.includes('-ErrorAction SilentlyContinue'));
    expect(silenced.length).toBeGreaterThan(0);
    for (const entry of silenced) {
      const window = lines.slice(entry.index, entry.index + 5).join('\n');
      expect({ line: entry.line.trim(), tested: /\$null -eq|-eq \$null|Fail \d/.test(window) }).toEqual({
        line: entry.line.trim(),
        tested: true,
      });
    }
  });

  it('let every step fail, so no step is only a report', () => {
    // The floor under the printed-value shape a static test cannot see: every stage has to own at least one `Fail`, or it is a stage whose claim
    // nothing can contradict. The clean-up stop used to be exactly that. The count is read from the script's own `$script:Total` rather than pinned
    // here, so a stage added without its `Fail` is caught by the loop below and a stage added with one does not need this line edited as well.
    const text = code(prove);
    const stages = [...text.matchAll(/^Head (\d) '/gm)].map((match) => ({ number: match[1], index: match.index ?? 0 }));
    const declared = Number(/\$script:Total = (\d+)/.exec(text)?.[1]);
    expect(declared).toBeGreaterThan(0);
    expect(stages).toHaveLength(declared);
    for (const [position, stage] of stages.entries()) {
      const end = position + 1 < stages.length ? stages[position + 1].index : text.length;
      const body = text.slice(stage.index, end);
      expect({ step: stage.number, canFail: new RegExp(`Fail ${stage.number} `).test(body) }).toEqual({ step: stage.number, canFail: true });
    }
  });

  it('never swallow an error into a passing check', () => {
    // The class, not the instance. A `catch` that assigns nothing and carries on turns "this check could not run" into "this check passed" - which is
    // how a literal backspace in the psql path made the clean-up assertion vacuous for every run of this proof. Every catch here has to end in `Fail`,
    // `Say` or a rethrow, and a future one has to as well.
    const catches = (text: string): Array<{ line: number; body: string }> => {
      const found: Array<{ line: number; body: string }> = [];
      for (const match of text.matchAll(/catch\s*\{/g)) {
        let depth = 1;
        let index = (match.index ?? 0) + match[0].length;
        while (depth > 0 && index < text.length) {
          if (text[index] === '{') depth += 1;
          else if (text[index] === '}') depth -= 1;
          index += 1;
        }
        const body = text.slice((match.index ?? 0) + match[0].length, index - 1);
        found.push({ line: text.slice(0, match.index).split('\n').length, body });
      }
      return found;
    };

    for (const [name, text] of [['prove-recovery.ps1', code(prove)], ['install-recovery-service.ps1', code(install)]] as const) {
      const vacuous = catches(text).filter((entry) => !/\b(Fail|Say|throw)\b/.test(entry.body));
      expect({ name, vacuous }).toEqual({ name, vacuous: [] });
    }
  });

  it('fail when `status --json` prints something that is not JSON, instead of asserting against a null', () => {
    expect(code(prove)).toContain('function Get-RecoveryStatus {');
    expect(code(prove)).toContain('param([int]$Step)');
    expect(code(prove)).toContain("Fail $Step '`clinic-recovery status --json` to print JSON'");
    expect(code(prove)).toContain('$status = Get-RecoveryStatus -Step 3');
    expect(code(prove)).toContain('$failing = Get-RecoveryStatus -Step 4');
    expect(code(prove)).toContain('$blocked = Get-RecoveryStatus -Step 4');
  });

  it('search the installation for a copy of the key, and fail when the search cannot run', () => {
    // `-ErrorAction SilentlyContinue` made the most important check in the file pass when it could not look: no result reads as "the key is only on the
    // stick".
    const scan = code(prove).split('\n').find((line) => line.includes("Filter '*age.key'"));
    expect(scan).toBeDefined();
    expect(scan).toContain('-ErrorAction Stop');
    expect(scan).not.toContain('SilentlyContinue');
    expect(code(prove)).toContain("Fail 1 'the installation to be searchable for a copy of the key'");
    // And nothing in the proof reads a variable it never sets, which is what the removed `$before` block was.
    expect(code(prove)).not.toContain('$before');
  });

  it('carry no control characters, because one of them ate a path', () => {
    // Found in the proof: a `\b` written into a string became a backspace, so the path named a file that could not exist and the check around it passed
    // for the wrong reason. Nothing in these files needs a control character other than a newline, a carriage return or a tab.
    // Named by path rather than by leaf, so a file that lives outside `recovery` can be held to the same rule - the elevation check and its test were
    // outside this list and outside the rule until they were added here.
    for (const file of [
      'deploy/windows/recovery/install-recovery-service.ps1',
      'deploy/windows/recovery/prove-recovery.ps1',
      'deploy/windows/recovery/test-cli-order.ps1',
      'deploy/windows/recovery/test-wait-service.ps1',
      'deploy/windows/recovery/test-stages.ps1',
      'deploy/windows/native/assert-install-elevation.ps1',
      'deploy/windows/setup/test-install-elevation.ps1',
      'deploy/windows/setup/test-install-retry.ps1',
    ]) {
      const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
      const offending = [...text].filter((character) => character.charCodeAt(0) < 32 && !'\n\r\t'.includes(character));
      expect({ file, offending }).toEqual({ file, offending: [] });
    }
    // The two added files also carry no silenced error at all. Not a rule for the recovery scripts above - `install-recovery-service.ps1` has eight, each
    // with the reason it is allowed - but a new file should not need the exception, and neither of these does.
    for (const file of ['deploy/windows/native/assert-install-elevation.ps1', 'deploy/windows/setup/test-install-elevation.ps1', 'deploy/windows/setup/test-install-retry.ps1']) {
      const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
      expect({ file, silenced: text.split('\n').filter((line) => line.includes('-ErrorAction SilentlyContinue')).length }).toEqual({ file, silenced: 0 });
    }
  });

  it('write the deadlines it runs its children under, so the proof can be shorter than the job that waits on it', () => {
    expect(code(prove)).toContain('[int]$BackupTimeoutMinutes = 10');
    expect(code(prove)).toContain('[int]$RehearsalTimeoutMinutes = 10');
    expect(code(prove)).toContain('[int]$KeyCheckTimeoutMinutes = 2');
    expect(code(prove)).toContain("Set-DotEnvValue -Path $envFile -Key 'RECOVERY_BACKUP_TIMEOUT_MINUTES'");
    expect(code(prove)).toContain("Set-DotEnvValue -Path $envFile -Key 'RECOVERY_REHEARSAL_TIMEOUT_MINUTES'");
    expect(code(prove)).toContain("Set-DotEnvValue -Path $envFile -Key 'RECOVERY_KEY_CHECK_TIMEOUT_MINUTES'");
  });

  it('name the stage it is in, with the clock, so a stall is not a silence', () => {
    expect(code(prove)).toContain("Say ('--- ' + $Number + '/' + $script:Total + '  ' + $Text + '    [' + (Get-Date -Format 'HH:mm:ss') + ']')");
    expect(code(prove)).toContain("Say ('    (stage ' + $script:StageNumber + ' took ' + $took + 's)')");
    // And the case for it runs the function rather than reading it: the behaviour is a timestamp, which text cannot assert.
    expect(workflow).toContain('deploy\\windows\\recovery\\test-stages.ps1');
  });
});

describe('the job that runs them', () => {
  it('calls the installer as one step and reports its exit code as the step', () => {
    expect(workflow).toContain('deploy\\windows\\native\\native-stack.ps1');
    expect(workflow).toContain('native-stack.ps1 failed at its step $LASTEXITCODE');
    expect(workflow).toContain('prove-recovery.ps1 failed at its step $LASTEXITCODE');
  });

  it('checks the installer script is there before calling it, so a missing file names its lane', () => {
    // `powershell -File <missing>` exits -196608, and a red that reads -196608 sends whoever sees it looking for a numeric bug. The stack script is the
    // installer's file and lands with #305; until then this job cannot run, and it has to say that rather than fail with a number.
    const checkAt = workflow.indexOf("if (-not (Test-Path -LiteralPath $stack))");
    const callAt = workflow.indexOf('-File $stack');
    expect(checkAt).toBeGreaterThan(-1);
    expect(callAt).toBeGreaterThan(checkAt);
    expect(workflow).toContain('belongs to the installer');
    expect(workflow).not.toContain('-File deploy\\windows\\native\\native-stack.ps1');
  });

  it('runs on windows-latest, on a pull request, with a bounded job', () => {
    expect(workflow).toContain('runs-on: windows-latest');
    expect(workflow).toContain('pull_request:');
    expect(workflow).toMatch(/timeout-minutes: \d+/);
    // Windows PowerShell 5.1, not pwsh: a clinic's machine has 5.1 and these scripts target it.
    expect(workflow).toContain('shell: powershell');
  });

  it('keeps the logs and the state when it fails, because the run is gone afterwards', () => {
    expect(workflow).toContain('if: failure()');
    expect(workflow).toContain('clinic-recovery.log');
    expect(workflow).toContain('state.json');
  });

  it('puts the failure where a lane without a token can read it', () => {
    // A job log needs a token and an artifact needs one too, so a red run whose log nobody can read costs the next person an hour - which is what a
    // 44-minute silence at step 9 cost. The comment is the only route out of the runner that this lane can read.
    expect(workflow).toContain('pull-requests: write');
    expect(workflow).toContain('gh pr comment');
    expect(workflow).toContain('GH_TOKEN');
    // Redacted before it leaves the runner, not after.
    expect(workflow).toContain('function Redact');
    expect(workflow).toContain('postgresql://***@');
  });

  it('names the branch head in the failure comment, not the merge commit GitHub checks out', () => {
    // `GITHUB_SHA` on a `pull_request` event is the synthetic `pull/<n>/merge` commit, so a comment headed with it names a sha nobody pushed and sends a
    // reader to a commit that is not the change - the same class as a check that looks in the wrong directory: precise-looking, pointed at the wrong
    // thing. The payload carries the real head. `GITHUB_HEAD_SHA` is not a variable, and the desktop lane's first attempt at this guard certified the
    // wrong sha because it looked for a variable name rather than for the source, so this asserts the source.
    // The script, not the prose: this file explains the defect in a comment, and a comment that names `GITHUB_SHA` is not a line that reads it.
    const runLines = workflow
      .split('\n')
      .filter((line) => !line.trim().startsWith('#'));
    const run = runLines.join('\n');
    const assignments = runLines.filter((line) => /^\s*\$head\s*=/.test(line));
    expect(assignments).toHaveLength(1);
    expect(assignments[0]).toMatch(/\$event\.pull_request\.head\.sha/);
    expect(run).not.toContain('GITHUB_SHA');
    expect(run).not.toContain('GITHUB_HEAD_SHA');
    // Inside the branch that only runs for a pull request, and before the comment that uses it: an assignment outside that branch would read the payload
    // of a `workflow_dispatch`, which has no pull request to name.
    const branchAt = workflow.indexOf("if ($env:GITHUB_EVENT_NAME -eq 'pull_request'");
    const headAt = workflow.indexOf('$head = $event.pull_request.head.sha');
    const commentAt = workflow.indexOf('gh pr comment');
    expect(branchAt).toBeGreaterThan(-1);
    expect(headAt).toBeGreaterThan(branchAt);
    expect(headAt).toBeLessThan(commentAt);
    // And the header is that sha.
    expect(workflow).toContain("'**Windows recovery failed on `' + $head.Substring(0, 8)");
  });

  it('gives the proof a bound shorter than the job budget, so the child fails before the job does', () => {
    // The hierarchy that hid the stall: a 45-minute backup inside a 75-minute job whose proof also has to restore, rehearse and clean up. The job died
    // and the child never spoke. This asserts the relation, not the number, so a later edit to either side has to keep it true.
    const budget = /timeout-minutes:\s*(\d+)/.exec(workflow);
    expect(budget).not.toBeNull();
    const jobMinutes = Number(budget![1]);
    const bounds = [...workflow.matchAll(/-(Backup|Rehearsal|KeyCheck)TimeoutMinutes (\d+)/g)].map((match) => Number(match[2]));
    expect(bounds).toHaveLength(3);
    for (const minutes of bounds) expect(minutes).toBeLessThan(jobMinutes);
    // And the proof is told them on its own step, rather than inheriting a default it never states.
    expect(workflow).toContain('-BackupTimeoutMinutes 10 -RehearsalTimeoutMinutes 10 -KeyCheckTimeoutMinutes 2');
  });
});
