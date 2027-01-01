import fs from 'fs';
import path from 'path';

/**
 * #1187: the schema step the restore runs has to be *in the installation*, and the service that runs it has to be stopped while its program is replaced.
 *
 * Two defects, one run of a real Windows machine (2027-01-01, `windows-update-restore.yml`, head `4d2e62f6`):
 *
 *   - a pre-update backup, restored on the updated machine, was refused with `schema-step-missing`. `restore.ts` looks for `schema-step.ps1` at
 *     `<appDir>\deploy\windows\native\schema-step.ps1` first and at the bundle's copy second - and on an installed machine neither existed, because
 *     `install-host.ps1` copied `deploy\backup` into the installation and nothing else of `deploy\`. The update's phases had the same gap and got away
 *     with it only because they run from the payload, which the restore has no equivalent of.
 *   - the backup service's error log held `Cannot find module 'C:\Program Files\KelanCare\Host\app\dist\cli\clinic-recovery.js'`, and it had no
 *     `service_started` line for the whole of the replacement: it kept running - and was restarted by its own failure actions - while the installer
 *     replaced the program under it. It is not one of the fence's writers (the restore runs inside it), so nothing stopped it.
 *
 * What this holds, as a list of violations against the four files that have to agree. The mutations run *it* rather than re-implementing it, because a
 * guard whose teeth are only claimed is the thing this repository keeps finding in its own lanes.
 */
const ROOT = path.join(__dirname, '../../..');
const read = (file: string): string => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');

const FILES = {
  installHost: 'deploy/windows/setup/install-host.ps1',
  restore: 'server/src/recovery/restore.ts',
  nativeStack: 'deploy/windows/native/native-stack.ps1',
  apply: 'deploy/windows/update/apply-update.ps1',
};

type Sources = Record<keyof typeof FILES, string>;

const sources = (): Sources => ({
  installHost: read(FILES.installHost),
  restore: read(FILES.restore),
  nativeStack: read(FILES.nativeStack),
  apply: read(FILES.apply),
});

/** One phase's body out of `apply-update.ps1`'s switch, so a name in the wrong phase is not counted as the right one. */
const phaseOf = (text: string, name: string): string => {
  const starts = [...text.matchAll(/^  '([a-z_]+)' \{$/gm)].map((match) => ({ name: match[1], at: match.index ?? 0 }));
  const index = starts.findIndex((entry) => entry.name === name);
  if (index < 0) return '';
  const end = starts[index + 1]?.at ?? text.length;
  return text.slice(starts[index].at, end);
};

/** Where the restore looks for the step, as the code that looks for it writes it. */
const RESTORE_LOOKS_HERE = "path.join(config.appDir, 'deploy', 'windows', 'native', 'schema-step.ps1')";

const violations = ({ installHost, restore, nativeStack, apply }: Sources): string[] => {
  const found: string[] = [];

  // 1 - the restore still looks beside the installed program.
  if (!restore.includes(RESTORE_LOOKS_HERE)) {
    found.push(`restore.ts no longer looks for its schema step beside the installed program (${RESTORE_LOOKS_HERE})`);
  }

  // 2 - and the installation puts it there: copied, required, and read back.
  if (!/From = \(Join-Path \$deploySource 'windows'\); To = \(Join-Path \$deployTarget 'windows'\)/.test(installHost)) {
    found.push('install-host.ps1 does not copy deploy\\windows into Host\\app\\deploy\\windows, so the restore has no schema step on an installed machine');
  }
  if (!/\$required = @\([\s\S]*?'deploy\\windows\\native\\schema-step\.ps1'/.test(installHost)) {
    found.push('install-host.ps1 does not name deploy\\windows\\native\\schema-step.ps1 in the payload preflight, so a payload without it installs and fails later');
  }
  if (!/foreach \(\$needed in @\('windows\\native\\schema-step\.ps1', 'windows\\native\\schema\.ps1'\)\)/.test(installHost)) {
    found.push('install-host.ps1 does not read the copied schema step back after the copy, so a mirror that copied nothing would pass');
  }

  // 3 - the backup service is stopped before the program it runs is replaced, and started again after.
  if (!/foreach \(\$name in @\(\$ApiServiceName, \$WorkerServiceName, 'clinic-recovery'\)\)/.test(nativeStack)) {
    found.push("native-stack.ps1 does not stop clinic-recovery before it replaces Host\\app, so a repair or a reinstall replaces a running service's program");
  }
  const stopping = phaseOf(apply, 'stopping');
  if (!/Get-Service -Name 'clinic-recovery'/.test(stopping) || !/sc\.exe stop clinic-recovery/.test(stopping)) {
    found.push('apply-update.ps1 does not stop clinic-recovery in its `stopping` phase, so the installer replaces its program while it runs');
  }
  const starting = phaseOf(apply, 'starting');
  if (!/Get-Service -Name 'clinic-recovery'/.test(starting) || !/Start-Service -Name 'clinic-recovery'/.test(starting)) {
    found.push('apply-update.ps1 does not start clinic-recovery in its `starting` phase, so an update can leave the clinic with no backup service');
  }
  return found;
};

describe('the schema step the restore runs is in the installation (#1187)', () => {
  it('holds on the four files as they are', () => {
    expect(violations(sources())).toEqual([]);
  });

  it('bites: the copy of deploy\\windows taken out of the installation is reported', () => {
    const current = sources();
    const without = current.installHost
      .split('\n')
      .filter((line) => !/From = \(Join-Path \$deploySource 'windows'\)/.test(line))
      .join('\n');
    expect(without).not.toEqual(current.installHost);
    expect(violations({ ...current, installHost: without }).join('\n')).toMatch(/does not copy deploy\\windows into Host\\app\\deploy\\windows/);
  });

  it('bites: clinic-recovery dropped from the list that is stopped before the program is replaced is reported', () => {
    const current = sources();
    const without = current.nativeStack.replace(
      "foreach ($name in @($ApiServiceName, $WorkerServiceName, 'clinic-recovery')) {",
      'foreach ($name in @($ApiServiceName, $WorkerServiceName)) {',
    );
    expect(without).not.toEqual(current.nativeStack);
    expect(violations({ ...current, nativeStack: without }).join('\n')).toMatch(/does not stop clinic-recovery before it replaces/);
  });

  it('bites: a stop that moved into the phase after the replacement is reported', () => {
    const current = sources();
    const stopping = phaseOf(current.apply, 'stopping');
    // The same lines, in `starting` instead: the words are all still in the file, which is what a grep-shaped check would miss.
    const moved = current.apply
      .replace(stopping, stopping.replace(/^.*sc\.exe stop clinic-recovery.*$/m, '').replace(/^.*Get-Service -Name 'clinic-recovery'.*$/m, ''))
      .replace("  'ready' {", "  'ready' {\n    & sc.exe stop clinic-recovery | Out-Null\n    $null = Get-Service -Name 'clinic-recovery' -ErrorAction SilentlyContinue");
    expect(violations({ ...current, apply: moved }).join('\n')).toMatch(/does not stop clinic-recovery in its `stopping` phase/);
  });
});
