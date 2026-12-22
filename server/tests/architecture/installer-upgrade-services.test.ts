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

const SERVICES = ['clinic-gateway', 'clinic-worker', 'clinic-api', 'kelancare-postgres'];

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
  for (const service of SERVICES) {
    const stop = all.findIndex((line) => new RegExp(`^\\s*!insertmacro\\s+StopClinicService\\s+"${service}"`).test(line));
    if (stop < 0) found.push(`StopClinicService "${service}" is missing`);
    else if (stop > branch.start) found.push(`StopClinicService "${service}" is at or after the upgrade branch, so an upgrade may replace a running service's files`);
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
    const branch = upgradeBranch(script)!;
    const stopLine = lines.find((line) => /!insertmacro\s+StopClinicService\s+"clinic-api"/.test(line))!;
    const without = [...lines.slice(0, lines.indexOf(stopLine)), ...lines.slice(lines.indexOf(stopLine) + 1)];
    const inside = [...without.slice(0, branch.elseAt + 1), stopLine, ...without.slice(branch.elseAt + 1)].join('\n');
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
