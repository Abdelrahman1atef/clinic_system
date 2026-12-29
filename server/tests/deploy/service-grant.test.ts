import fs from 'fs';
import path from 'path';

/**
 * 079 (#1042, #1109): the restore's fence, and the one grant it rests on, as files.
 *
 * What the reader answers for each shape of descriptor is `deploy/windows/recovery/test-service-grant.ps1`'s, and it runs in `windows-recovery.yml`; what a
 * real service keeps is `test-service-control.ps1`'s, inside the recovery proof. Neither can run here, so this holds the two things that would make them
 * worthless: a second pattern for the same ACE, and a lane that stopped running them.
 */
const ROOT = path.resolve(__dirname, '../../..');
const read = (file: string): string => fs.readFileSync(path.join(ROOT, file), 'utf8');

const grant = read('deploy/windows/recovery/service-control.ps1');
const probe = read('deploy/windows/setup/assert-service-access.ps1');
const cases = read('deploy/windows/recovery/test-service-grant.ps1');
const lane = read('.github/workflows/windows-recovery.yml');

/** The code of a script without its comments: a rule about what a script does must not be satisfied, or broken, by what it says about itself. */
const code = (script: string): string => script.replace(/<#[\s\S]*?#>/g, '').split('\n').filter((line) => !line.trimStart().startsWith('#')).join('\n');

describe('the fence grant, as files', () => {
  it('has one pattern for an ACE, used by the read and by the replacement', () => {
    // They were two, both without flags: the replacement left an ACE the read could not see, and the read-back then confirmed the replacement.
    expect(code(grant).match(/\\\(A;/g)).toHaveLength(1);
    expect(code(grant)).toContain('[regex]::Matches($Sddl, (Get-AccountAcePattern $Sid))');
    expect(code(grant)).toContain('[regex]::Replace($before, (Get-AccountAcePattern $sid), \'\')');
  });

  it('is looked for by the probe before it is loaded, and loaded nowhere else in it', () => {
    const body = code(probe);
    const guard = body.indexOf('if (-not (Test-Path -LiteralPath $serviceControl)) {');
    const load = body.indexOf('. $serviceControl');
    expect(guard).toBeGreaterThan(-1);
    expect(load).toBeGreaterThan(guard);
    expect(body.match(/service-control\.ps1/g)).toHaveLength(1);
    // The missing file is a finding, so the run still ends in its summary and exit 1 rather than in a pass.
    expect(body.slice(guard, load)).toContain('Bad (');
  });

  it('runs its cases in CI, once as shipped and once for every defect the case file can put back', () => {
    const mutants = /\[ValidateSet\(([^)]*)\)\]\[string\]\$Mutant/.exec(cases)?.[1] ?? '';
    expect(mutants).toBe("'flags', 'first', 'unguarded'");
    expect(lane).toContain('test-service-grant.ps1 failed at its case above');
    expect(lane).toContain(`foreach ($mutant in @(${mutants})) {`);
    // Before the stack: the cases need no service, and a red here should not wait for one.
    const stack = lane.indexOf('- name: the native stack');
    expect(stack).toBeGreaterThan(-1);
    expect(lane.indexOf('test-service-grant.ps1')).toBeLessThan(stack);
  });
});
