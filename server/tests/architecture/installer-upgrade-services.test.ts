import fs from 'fs';
import path from 'path';

/**
 * 079 (#416): an upgrade must not leave a machine with no clinic services.
 *
 * `installer.nsh`'s `customUnInstall` stops the four services, and it used to deregister them either way - with the comment "an upgrade replaces them".
 * The replacement happens in `native-stack.ps1` steps 8 and 9, which is minutes later, so the window in which the machine had no services at all was the
 * whole of the new install's steps 1 to 8. A failure in that window leaves the clinic unreachable with its data, configuration and logs intact, and
 * nothing on the machine says that re-running the setup restores it. Found during an upgrade test on 2026-12-22.
 *
 * The rule this file holds: **the deregistration is inside the non-upgrade branch, and the stop is not.** A future edit that moves one `RemoveClinicService`
 * call out of that branch is reported, and so is one that deletes the branch and deregisters unconditionally again.
 */
const INSTALLER = path.resolve(__dirname, '../../../desktop/installer/installer.nsh');
const script = fs.readFileSync(INSTALLER, 'utf8');
const lines = script.split('\n');

/** The block that decides whether this pass is an upgrade, as `{ start, elseAt, end }` line indexes (0-based), or null when it is not there. */
const upgradeBranch = (text: string): { start: number; elseAt: number; end: number } | null => {
  const all = text.split('\n');
  const start = all.findIndex((line) => /\$\{If\}\s+\$ClinicUpgrade\s*==\s*"1"/.test(line));
  if (start < 0) return null;
  // The first `${Else}` and the first `${EndIf}` after it. The branch is flat on purpose; a nested one would make this guard guess.
  const elseAt = all.findIndex((line, index) => index > start && /^\s*\$\{Else\}\s*$/.test(line));
  if (elseAt < 0) return null;
  const end = all.findIndex((line, index) => index > elseAt && /^\s*\$\{EndIf\}\s*$/.test(line));
  if (end < 0) return null;
  return { start, elseAt, end };
};

/** Every `!insertmacro RemoveClinicService` call, with the line it is on. */
const removals = (text: string): number[] =>
  text
    .split('\n')
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => /^\s*!insertmacro\s+RemoveClinicService\b/.test(line))
    .map(({ index }) => index);

/** The four services, named once. */
const SERVICES = ['clinic-gateway', 'clinic-worker', 'clinic-api', 'kelancare-postgres'];

describe('an upgrade keeps the clinic service registrations (#416)', () => {
  it('stops all four services either way', () => {
    for (const service of SERVICES) {
      expect(script).toMatch(new RegExp(`!insertmacro StopClinicService "${service}"`));
    }
  });

  it('deregisters only in the branch that is not an upgrade', () => {
    const branch = upgradeBranch(script);
    expect(branch).not.toBeNull();
    const inside = removals(script).filter((index) => index > branch!.elseAt && index < branch!.end);
    const outside = removals(script).filter((index) => index < branch!.elseAt || index > branch!.end);
    expect(inside).toHaveLength(SERVICES.length);
    expect(outside).toEqual([]);
  });

  it('says in the uninstall record what it did with the registrations', () => {
    expect(script).toMatch(/services: stopped, registrations kept - an upgrade replaces them/);
  });

  it('bites: a removal moved out of the branch is reported', () => {
    const line = '    !insertmacro RemoveClinicService "clinic-api" "the clinic\'s API"';
    expect(script).toContain(line);
    const mutated = script.replace(line, '');
    expect(mutated).not.toEqual(script);
    const branch = upgradeBranch(mutated)!;
    const outside = removals(mutated).filter((index) => index < branch.elseAt || index > branch.end);
    const moved = mutated.split('\n');
    // Put the call back, but before the branch - which is the shape of the defect: deregistering either way.
    const before = [...moved.slice(0, branch.start), line, ...moved.slice(branch.start)].join('\n');
    const movedBranch = upgradeBranch(before)!;
    expect(removals(before).filter((index) => index < movedBranch.elseAt || index > movedBranch.end)).toHaveLength(1);
  });

  it('bites: deregistering unconditionally is reported', () => {
    const branch = upgradeBranch(script)!;
    // The shape this file exists to prevent: the branch removed, so every pass deregisters. The file has other upgrade branches further down, so the
    // question is not "is there any branch" but "is any removal outside the first one" - which is what the assertion above asks.
    const flat = [...lines.slice(0, branch.start), ...lines.slice(branch.elseAt + 1, branch.end), ...lines.slice(branch.end + 1)].join('\n');
    expect(flat).not.toEqual(script);
    const firstUpgradeIf = flat.split('\n').findIndex((line) => /\$\{If\}\s+\$ClinicUpgrade\s*==\s*"1"/.test(line));
    const outside = removals(flat).filter((index) => firstUpgradeIf < 0 || index < firstUpgradeIf);
    expect(outside.length).toBeGreaterThan(0);
  });
});
