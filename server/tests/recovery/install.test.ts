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

  it('put the heartbeat where the API reads it, in Recovery and not Logs', () => {
    // A service that can rewrite the record of when it last backed up in a directory it already writes can hide its own failure.
    expect(code(install)).toContain("$heartbeat = Join-Path $recoveryDir 'backup-heartbeat'");
    expect(code(install)).toContain("Set-DotEnvValue -Path $envFile -Key 'BACKUP_HEARTBEAT_FILE'");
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
    expect(code(install)).toContain('if ($installerAccount -ne \'\') { $logGrants += ($installerAccount');
    expect(code(install)).toContain('if ($installerAccount -ne \'\') { $readGrants += ($installerAccount');
    // Resolved before it is granted: an account that cannot be translated would fail icacls and stop the install over a grant nobody needed.
    expect(code(install)).toContain('Translate([System.Security.Principal.SecurityIdentifier])');
  });

  it('gives the recovery account what it needs and no more', () => {
    expect(code(install)).toContain('Set-DirectoryAcl -Path $recoveryDir');
    expect(code(install)).toContain('Set-DirectoryAcl -Path $backupsDir');
    expect(code(install)).toContain('Set-DirectoryAcl -Path $logsDir');
    // Read only on the configuration and the documents: a backup service that could write the uploads could delete a patient's file.
    expect(code(install)).toContain('Set-DirectoryAcl -Path $configurationDir');
    expect(code(install)).toContain('Set-DirectoryAcl -Path $uploadsDir');
    expect(code(install)).toContain("':(OI)R'");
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
    expect(code(prove)).toContain("@($cli, $Command, '--bundle-root', $BundleRoot)");
    // Every call names a command, and none of them smuggles one in through the flags.
    const calls = [...code(prove).matchAll(/Invoke-Recovery -Command '([a-z-]+)'/g)].map((match) => match[1]);
    expect(calls.length).toBeGreaterThan(3);
    for (const command of calls) expect(['once', 'check-key', 'rehearse', 'status']).toContain(command);
    expect(code(prove)).not.toContain('Invoke-Recovery -ArgList');
    // The behaviour is a PowerShell case, run by the workflow against the real parser, because a text assertion is not a test of an order.
    expect(workflow).toContain('test-cli-order.ps1');
  });

  it('prove the failure a clinic never notices by itself: the disk that is gone', () => {
    expect(code(prove)).toContain('Remove-Item -LiteralPath $TargetDir -Recurse -Force');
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
});
