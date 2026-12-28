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
const schema = fs.readFileSync(path.join(ROOT, 'deploy/windows/native/schema.ps1'), 'utf8');
const installHost = fs.readFileSync(path.join(ROOT, 'deploy/windows/setup/install-host.ps1'), 'utf8');
const installer = fs.readFileSync(path.join(ROOT, 'desktop/installer/installer.nsh'), 'utf8');

describe('the apply driver, as a file', () => {
  it('has one branch per phase the journal names, in the order the journal runs them', () => {
    // Read out of the module rather than listed here: a phase added to `APPLY_PHASES` and not to the driver would make the journal name a step
    // nothing performs, and the apply would report a phase done that never ran.
    const branches = [...driver.matchAll(/^\s{2}'([a-z_]+)' \{$/gm)].map((match) => match[1]);
    expect(branches).toEqual([...APPLY_PHASES]);
  });

  it('performs each phase through the thing that already does it, not through a second copy', () => {
    // The backup is the recovery service's own, taken while the clinic is still answering.
    expect(driver).toContain("'once'");
    expect(driver).toContain("'--env-file'");
    // The fence is `kelancare-update fence`, which is `windowsWriters` - the answer the restore already relies on.
    expect(driver).toContain("& $nodeExe $cli 'fence'");
    // The installer replaces the files and does not migrate: the next phase is the only thing that does.
    expect(driver).toContain('/SKIPSCHEMA');
    // The schema order, from the one file that owns it.
    expect(driver).toContain("'..\\native\\schema.ps1'");
    // Readiness is the installation's own check, with its --ssl-no-revoke and its two failure sentences.
    expect(driver).toContain("'..\\setup\\wait-for-ready.ps1'");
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
    expect(installer).toContain('$SchemaArguments$BackupArguments');
    expect(installHost).toContain('[switch]$NoSchema');
    expect(installHost).toContain("if ($NoSchema) { $arguments += '-NoSchema' }");
  });

  it('keeps the default path exactly as it was: no argument, the schema runs', () => {
    // Every lane and every person installs without `/SKIPSCHEMA`, and their install must be the one it always was.
    expect(installer).toContain('StrCpy $SchemaArguments ""');
    expect(installHost).toContain("'-ClinicAddress', $ClinicAddress");
  });

  it('has one schema order, called by both callers', () => {
    expect(schema).toContain('function Invoke-ClinicSchema');
    expect(installHost).not.toContain("'dist/cli/db-roles.js'");
    expect(driver).not.toContain("'dist/cli/db-roles.js'");
  });
});
