import fs from 'fs';
import path from 'path';

import { APPLY_PHASES } from '../../src/cli/update/apply';

/**
 * 079 (WP-06 slice 2, T030): the platform half of the apply, as a file.
 *
 * `deploy/windows/update/apply-update.ps1` cannot run here (there is no Windows machine in this environment), so this suite holds the properties that
 * make it survivable on one - the same shape `tests/deploy/windows-native.test.ts` holds the installer to. The order and the journal are the
 * TypeScript half's (`apply.test.ts`, `cli.test.ts`); this is what those phases actually run.
 */

const ROOT = path.resolve(__dirname, '../../..');
const driver = fs.readFileSync(path.join(ROOT, 'deploy/windows/update/apply-update.ps1'), 'utf8');
const accountHelper = fs.readFileSync(path.join(ROOT, 'deploy/windows/setup/service-account.ps1'), 'utf8');
const schema = fs.readFileSync(path.join(ROOT, 'deploy/windows/native/schema.ps1'), 'utf8');
const installHost = fs.readFileSync(path.join(ROOT, 'deploy/windows/setup/install-host.ps1'), 'utf8');
const installer = fs.readFileSync(path.join(ROOT, 'desktop/installer/installer.nsh'), 'utf8');

describe('the apply driver, as a file', () => {
  // Read as branches rather than as one text: a command that exists in the file but sits in the wrong phase is the defect this reads for - the
  // backup in `stopping`, or the fence in `replacing`, would each be a real machine doing the right thing at the wrong moment.
  const body = (phase: string): string => {
    const start = driver.indexOf(`  '${phase}' {`);
    expect(start).toBeGreaterThan(-1);
    const later = APPLY_PHASES.map((other) => driver.indexOf(`  '${other}' {`)).filter((index) => index > start);
    return driver.slice(start, later.length === 0 ? driver.indexOf('  default {') : Math.min(...later));
  };

  it('has one branch per phase the journal names, in the order the journal runs them', () => {
    // Read out of the module rather than listed here: a phase added to `APPLY_PHASES` and not to the driver would make the journal name a step
    // nothing performs, and the apply would report a phase done that never ran.
    const branches = [...driver.matchAll(/^\s{2}'([a-z_]+)' \{$/gm)].map((match) => match[1]);
    expect(branches).toEqual([...APPLY_PHASES]);
  });

  it('performs each phase through the thing that already does it, and only in that phase', () => {
    // The backup is the recovery service's own, taken while the clinic is still answering - and it is not the fence's business.
    expect(body('backing_up')).toContain("'once'");
    expect(body('backing_up')).toContain("'--env-file'");
    expect(body('backing_up')).not.toContain("'fence'");
    // The fence is `kelancare-update fence`, which is `windowsWriters` - the answer the restore already relies on.
    expect(body('stopping')).toContain("'fence'");
    expect(body('stopping')).not.toContain("'once'");
    // The installer replaces the files and does neither the schema nor the starts: the next phases are the only things that do.
    expect(body('replacing')).toContain('/SKIPSCHEMA');
    expect(body('replacing')).toContain('/NOSTART');
    expect(body('replacing')).toContain('Start-Process');
    expect(body('replacing')).not.toContain('Invoke-ClinicSchema');
    // The schema order, from the one file that owns it.
    expect(body('migrating')).toContain("'..\\native\\schema.ps1'");
    expect(body('migrating')).toContain('Invoke-ClinicSchema');
    expect(body('migrating')).not.toContain('Start-Process');
    // Starting is a start, not a registration: the setup registered them.
    expect(body('starting')).toContain('Start-Service');
    // Readiness is the installation's own check, with its --ssl-no-revoke and its two failure sentences.
    expect(body('ready')).toContain("'..\\setup\\wait-for-ready.ps1'");
    expect(body('ready')).toContain('/health/ready');
  });

  it('reads back the account each writer is running as, from its process, after starting it', () => {
    // #1070. Step 8 of the installation starts each service and reads the account off its process; the update passes `-NoStart`, so the path that
    // replaces the service definitions and then starts them had no such check at all - and an update is exactly when the definitions change. A
    // service defined for `NT SERVICE\clinic-api` that runs as LocalSystem is a clinic whose every ACL names an account nothing runs as, and the
    // installation reported success once for exactly that reason because nothing asked.
    const starting = body('starting');
    // One definition, dot-sourced: the read-back, the virtual account it must be, and the comparison. The installation's step 8 loads the same file,
    // so a change to what a clinic writer must run as cannot land in one path and miss the other.
    expect(starting).toContain("'..\\setup\\service-account.ps1'");
    expect(starting).toContain('. $accountHelper');
    expect(starting).toContain('Test-RunningAccount -Name $name');
    // The three writers the fence stopped, and not the database: `kelancare-postgres` runs as the account its own installer gave it, so holding it to
    // `NT SERVICE\kelancare-postgres` would refuse every machine.
    expect(starting).toContain("$writers = @('clinic-api', 'clinic-worker', 'clinic-gateway')");
    expect(starting).toContain('$writers -contains $name');
    // Read and compared are two answers, and the phase stops with the one it found: a process that cannot be read is not a mismatch.
    expect(starting).toContain('if (-not $account.Read) { Stop-Phase');
    expect(starting).toContain('if (-not $account.Matches) { Stop-Phase');
    // And the comparison is the helper's, against a literal account - not something the caller passes in and could get wrong on its own.
    expect(accountHelper).toContain("return ('NT SERVICE\\' + $Name)");
    expect(accountHelper).toContain('GetOwner');
    expect(accountHelper).toContain('function Test-RunningAccount');
  });

  it('runs the installer the gate proved, not one that appeared afterwards', () => {
    // The gate verified the installer's Authenticode signature and its digest before the apply was allowed to start. Between that and this run the
    // package directory is on disk and writable, so the digest is checked again here.
    expect(driver).toContain('function Get-Sha256');
    expect(driver).toContain('$manifest.installer.sha256');
    // The setup reports its own failures in a box and finishes, so its exit code is not the answer on its own: the version record is.
    expect(driver).toContain('installation.json');
  });

  it('answers ready only with both facts: the version installed, and the clinic answering', () => {
    const ready = driver.slice(driver.indexOf("  'ready' {"));
    expect(ready).toContain('installation.json');
    expect(ready).toContain("'/health/ready'");
    expect(ready.indexOf('installation.json')).toBeLessThan(ready.indexOf("'/health/ready'"));
  });

  it('never prints a stack trace, and never exits 0 without having done its phase', () => {
    expect(driver).toContain('trap {');
    expect(driver).toContain("Say ('FAILED  ' + $Phase + ': ' + $_.Exception.Message)");
    // A driver called with no phase or no package is a defect in the caller, and it says so rather than replacing nothing.
    expect(driver).toContain("if ($Phase -eq '')");
    expect(driver).toContain("if ($packageDir -eq '')");
    // One binding for the package, not two: `-Package`, which PowerShell binds by name. A second scan of the remaining arguments reads as a file that
    // does not know how it is called.
    expect(driver).toContain('[string]$Package');
    expect(driver).not.toContain('$Rest');
  });

  it('is pure ASCII and declares the PowerShell a clinic has', () => {
    expect([...driver].every((character) => character.charCodeAt(0) < 128)).toBe(true);
    expect(driver.startsWith('#Requires -Version 5.1')).toBe(true);
  });
});

describe('the stop before the schema, on the installer side', () => {
  it('takes /SKIPSCHEMA from the setup and passes -NoSchema to install-host', () => {
    // The apply runs the setup with `/SKIPSCHEMA`, and this is the path that argument travels: the setup's own parse, the variable, the call.
    expect(installer).toContain('StrCpy $SchemaArguments " -NoSchema"');
    // And the same path for the starts: `/NOSTART` -> `$StartArguments` -> `-NoStart`. Both, because `/SKIPSCHEMA` alone left the setup starting the
    // clinic again right after the fence stopped it.
    expect(installer).toContain('StrCpy $StartArguments " -NoStart"');
    expect(installer).toContain('$SchemaArguments$StartArguments$BackupArguments');
    expect(installHost).toContain('[switch]$NoSchema');
    expect(installHost).toContain('[switch]$NoStart');
    expect(installHost).toContain("if ($NoSchema) { $arguments += '-NoSchema' }");
    expect(installHost).toContain("if ($NoStart) { $arguments += '-NoStart' }");
  });

  it('keeps the default path exactly as it was: no argument, the schema runs', () => {
    // Every lane and every person installs without `/SKIPSCHEMA`, and their install must be the one it always was.
    expect(installer).toContain('StrCpy $SchemaArguments ""');
    expect(installer).toContain('StrCpy $StartArguments ""');
    expect(installHost).toContain("'-ClinicAddress', $ClinicAddress");
  });

  it('has one schema order, called by both callers', () => {
    expect(schema).toContain('function Invoke-ClinicSchema');
    expect(installHost).not.toContain("'dist/cli/db-roles.js'");
    expect(driver).not.toContain("'dist/cli/db-roles.js'");
  });
});

describe('the handover in the driver (#1096)', () => {
  // The same slice the cases above read, scoped here because `body` is defined inside the other describe.
  const phaseBody = (phase: string): string => {
    const start = driver.indexOf(`  '${phase}' {`);
    if (start === -1) throw new Error(`the driver has no ${phase} phase, so this case cannot say anything about it`);
    const later = APPLY_PHASES.map((other) => driver.indexOf(`  '${other}' {`)).filter((index) => index > start);
    return driver.slice(start, later.length === 0 ? driver.indexOf('  default {') : Math.min(...later));
  };

  it('starts the successor before the installer runs, and lets it record the phase', () => {
    const replacing = phaseBody('replacing');
    // Order is the whole change (#1096). Starting the successor after the installer finished meant the start was issued by the process the installer ends,
    // and the lane measured the result: the journal stopped at `replacing/started`, every service was stopped, no continuation process existed, and the
    // update had nobody left to continue it. Started before the installer, the successor is already running and waiting when the replacement happens.
    const startAt = replacing.indexOf('& schtasks /run /tn $ContinueTask');
    const installerAt = replacing.indexOf('Start-Process -FilePath $installer');
    for (const [name, at] of [['the continuation start', startAt], ['the installer', installerAt]] as const) {
      if (at === -1) throw new Error(`the replacing phase no longer contains ${name}, so this case cannot say anything about its order`);
    }
    expect(startAt).toBeLessThan(installerAt);
    // The successor is the writer of `replacing/done` now: the phase body records nothing itself, so a run cannot end with two answers about one phase.
    // The file's last line still records a phase whose driver survived, and `Complete-Phase` refuses one that is already recorded.
    expect(replacing).not.toContain('Complete-Phase -Note $PhaseNote');
    expect(driver).toContain("if ([string]$last.phase -ne $Phase -or [string]$last.state -ne 'started') { return }");
    // What the driver does instead is wait for the successor's own entry and report it - including the failure, which is a phase that says so rather than a
    // poll that times out.
    expect(replacing).toContain('$handoverEntry');
    expect(replacing).toContain("if ($handoverEntry -eq ([string]$Phase + '/failed'))");
    expect(replacing).toContain('Set-PhaseNote -Note $handoverNote');
    expect(replacing).toContain('exit 7');
    // And the condition it reports is the version the installer landed, not a clock.
    expect(replacing).toContain('after the installation reported ');
  });

  it('takes the handover from the environment, because the driver that runs replacing is the installed one', () => {
    // A parameter this file grew would be a binding error on every machine updating from a version that predates the handover, which would fail the phase.
    // An environment variable an older driver ignores is a driver that simply does not hand over, which `apply.ts` already answers for.
    expect(driver).toContain('$journalFile = [string]$env:KELANCARE_APPLY_JOURNAL');
    expect(driver).toContain('$ContinueTask = [string]$env:KELANCARE_CONTINUE_TASK');
    // One journal, one path: the driver records into the journal the CLI writes, not into a second one it derives for itself.
    expect(driver).toContain("if ($journalFile -eq '') { $journalFile = Join-Path $DataRoot 'apply-journal.json' }");
    expect(driver).toContain('$file = $journalFile');
  });

  it('writes the note into the entry the phase recorded, and only there', () => {
    // The note is the one field the journal's own shape cannot carry, and it belongs on the entry for the phase - not on a second entry of its own, which
    // would make a journal nobody can read. Since the successor is the writer of `replacing/done`, the driver no longer writes the handover note at all: it
    // carries the successor's note back onto the entry (`Set-PhaseNote`), and refuses to touch anything that is not its own finished phase.
    expect(driver).toContain("if ($Note -ne '') { $entry['note'] = $Note }");
    expect(driver).toContain('[pscustomobject]$entry');
    expect(driver).toContain("if ([string]$last.phase -ne $Phase -or [string]$last.state -ne 'done') { return }");
    expect(driver).toContain('Set-PhaseNote -Note $handoverNote');
    // The words the CLI reads, spelled once, in the CLI: a case in `apply.test.ts` reads the constant and the continuation's note is built from it.
    expect(driver).not.toContain("$PhaseNote = 'continued by task '");
  });
});
