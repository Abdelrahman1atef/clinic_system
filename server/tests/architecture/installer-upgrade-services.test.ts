import fs from 'fs';
import path from 'path';

/**
 * 079 (#416): an upgrade must not leave a machine with no clinic services, and must not replace the files of services still running.
 *
 * `installer.nsh`'s `customUnInstall` used to stop **and** deregister the four services either way, with the comment "an upgrade replaces them". The
 * replacement happens in `native-stack.ps1` steps 8 and 9, minutes later, so the window in which the machine had no services at all was the whole of the
 * new install's steps 1 to 8. A failure in that window left the clinic unreachable with its data, configuration and logs intact, and nothing on the
 * machine said that re-running the setup restores it. Found in an upgrade test on 2026-12-22.
 *
 * Two rules, and they pull in opposite directions on purpose:
 *
 *   - **the stop happens in both paths**: a service whose files are about to be replaced must not be running, so every `StopClinicService` call has to
 *     be above the upgrade branch;
 *   - **the deregistration happens only when nothing is coming to re-register them**: every `RemoveClinicService` call has to be inside the branch that
 *     is not an upgrade.
 *
 * The guard is one function, `violations`, and the mutations run *it* rather than re-implementing it - which is what makes "this guard bites" a claim
 * worth anything.
 */
const INSTALLER = path.resolve(__dirname, '../../../desktop/installer/installer.nsh');
const script = fs.readFileSync(INSTALLER, 'utf8');
const lines = script.split('\n');

// The five the installation registers. `clinic-recovery` was missing from the uninstaller entirely (#741), so it is named here with the rest: the guard
// counts what the non-upgrade branch deregisters, and a service the list does not know about is a service that can be left behind without a red.
// It runs out of `Host\bin`, so it is stopped before that folder is removed like the other four, and it is deregistered only when nothing is coming to
// re-register it - `install-host.ps1` step 10 does re-register it on an upgrade, so it belongs on the same side of the branch as the rest.
const SERVICES = ['clinic-recovery', 'clinic-gateway', 'clinic-worker', 'clinic-api', 'kelancare-postgres'];

/** The branch that decides whether this pass is an upgrade: `{ start, elseAt, end }` line indexes (0-based), or null when it is not there. */
const upgradeBranch = (text: string): { start: number; elseAt: number; end: number } | null => {
  const all = text.split('\n');
  const start = all.findIndex((line) => /\$\{If\}\s+\$ClinicUpgrade\s*==\s*"1"/.test(line));
  if (start < 0) return null;
  const elseAt = all.findIndex((line, index) => index > start && /^\s*\$\{Else\}\s*$/.test(line));
  if (elseAt < 0) return null;
  const end = all.findIndex((line, index) => index > elseAt && /^\s*\$\{EndIf\}\s*$/.test(line));
  if (end < 0) return null;
  return { start, elseAt, end };
};

const callsTo = (text: string, macro: string): number[] =>
  text
    .split('\n')
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => new RegExp(`^\\s*!insertmacro\\s+${macro}\\b`).test(line))
    .map(({ index }) => index);

/** Everything this guard holds, as a list of violations. Empty means the file is right. */
const violations = (text: string): string[] => {
  const found: string[] = [];
  const branch = upgradeBranch(text);
  if (!branch) {
    found.push('there is no `${If} $ClinicUpgrade == "1"` branch, so every pass deregisters');
    return found;
  }

  const all = text.split('\n');
  // **Every copy of the call, not the first one.** The installer stops this build's services and the previous build's, so there are two sets now, and a
  // single `findIndex` reported whichever came first - which let a stop sit after the upgrade branch, invisible, as long as an earlier copy existed.
  // That is the #416 failure this guard exists to prevent, and it is how it passed at the head that added the second set.
  const stops = callsTo(text, 'StopClinicService');
  for (const service of SERVICES) {
    const mine = stops.filter((index) => new RegExp(`"${service}"`).test(all[index]));
    if (mine.length === 0) {
      found.push(`StopClinicService "${service}" is missing`);
      continue;
    }
    const late = mine.filter((index) => index > branch.start);
    if (late.length > 0) found.push(`StopClinicService "${service}" is at or after the upgrade branch (line ${late[0] + 1}), so an upgrade may replace a running service's files`);
  }

  const removals = callsTo(text, 'RemoveClinicService');
  const inside = removals.filter((index) => index > branch.elseAt && index < branch.end);
  const outside = removals.filter((index) => index < branch.elseAt || index > branch.end);
  if (inside.length !== SERVICES.length) found.push(`expected ${SERVICES.length} deregistrations inside the non-upgrade branch, found ${inside.length}`);
  if (outside.length > 0) found.push(`${outside.length} deregistration(s) outside the non-upgrade branch`);

  if (!/services: stopped, registrations kept/.test(text)) found.push('the uninstall record does not say what happened to the registrations');
  return found;
};

describe('an upgrade keeps the clinic service registrations and stops the services (#416)', () => {
  it('holds on the installer as it is', () => {
    expect(violations(script)).toEqual([]);
  });

  it('bites: a deregistration moved out of the non-upgrade branch is reported', () => {
    const branch = upgradeBranch(script)!;
    const line = lines[branch.elseAt + 2];
    expect(line).toMatch(/RemoveClinicService/);
    const mutated = [...lines.slice(0, branch.elseAt + 2), ...lines.slice(branch.elseAt + 3)].join('\n');
    const moved = [...mutated.split('\n').slice(0, branch.start), line, ...mutated.split('\n').slice(branch.start)].join('\n');
    expect(violations(moved).join('\n')).toMatch(/deregistration\(s\) outside the non-upgrade branch/);
  });

  it('bites: a stop moved into the non-upgrade branch is reported', () => {
    // By index, from the same scan the guard uses: there are two copies of this call now, and `indexOf(stopLine)` matched the text of whichever it found
    // first - the two copies are indented differently - so the mutation moved one and the guard, reading only its first match, never saw the move.
    const stops = callsTo(script, 'StopClinicService').filter((index) => /"clinic-api"/.test(lines[index]));
    expect(stops.length).toBeGreaterThan(0);
    const moved = stops[0];
    const stopLine = lines[moved];
    const rest = lines.filter((_, index) => index !== moved);
    const after = upgradeBranch(rest.join('\n'))!;
    const inside = [...rest.slice(0, after.elseAt + 1), stopLine, ...rest.slice(after.elseAt + 1)].join('\n');
    expect(violations(inside).join('\n')).toMatch(/StopClinicService "clinic-api" is at or after the upgrade branch/);
  });

  it('bites: the branch removed, so every pass deregisters, is reported', () => {
    const branch = upgradeBranch(script)!;
    const flat = [...lines.slice(0, branch.start), ...lines.slice(branch.elseAt + 1, branch.end), ...lines.slice(branch.end + 1)].join('\n');
    expect(flat).not.toEqual(script);
    // Either sentence is the right one: with the branch gone the deregistrations are outside it, and if a later upgrade branch is the first one the
    // guard finds, the same violation is reported against that. What matters is that the flattened file is not silent.
    expect(violations(flat).join('\n')).toMatch(/deregistration\(s\) outside the non-upgrade branch|no `\$\{If\} \$ClinicUpgrade == "1"` branch/);
  });
});
