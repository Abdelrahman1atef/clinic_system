import fs from 'fs';
import path from 'path';

/**
 * 079 (WP-06, T023/T024): the qualification harness, as a file.
 *
 * `deploy/windows/qualify/qualify-clinic.ps1` cannot run here - there is no Windows machine and no clinic in this environment - so this suite holds the
 * properties that make it worth quoting on one: every row the two tasks name exists, a row has exactly three states, and the record carries the build it
 * belongs to. What the rows actually see is the harness's own cases (`test-qualify-clinic.ps1`, run in `windows-setup.yml`), and the observations
 * themselves come from a person on a real machine.
 */

const ROOT = path.resolve(__dirname, '../../..');
const QUALIFY = path.join(ROOT, 'deploy/windows/qualify/qualify-clinic.ps1');
const CASES = path.join(ROOT, 'deploy/windows/qualify/test-qualify-clinic.ps1');
const WORKFLOW = path.join(ROOT, '.github/workflows/windows-setup.yml');

const script = fs.readFileSync(QUALIFY, 'utf8');
const cases = fs.readFileSync(CASES, 'utf8');
const workflow = fs.readFileSync(WORKFLOW, 'utf8');

/** The rows master-plan-r3.md:2508-2509 names for the two tasks. */
const ROWS: Record<string, string[]> = {
  T023: ['T023-A1', 'T023-A2', 'T023-A3', 'T023-P1', 'T023-F1', 'T023-F2'],
  T024: ['T024-R1', 'T024-R2', 'T024-P2', 'T024-E1', 'T024-W1', 'T024-S1', 'T024-X1'],
};

describe('the T023 and T024 qualification harness, as a file', () => {
  it('has every row the two tasks name, and each one under its own task', () => {
    // A row missing from the script is a row nobody has to do, and a row under the wrong task is filed against the wrong requirement. The ids are
    // written here rather than read from the script: a list that read itself would pass with every row deleted.
    for (const [task, ids] of Object.entries(ROWS)) {
      for (const id of ids) {
        expect(script).toContain(`-Id '${id}' -Task '${task}'`);
      }
    }
  });

  it('gives a row three states, and refuses a fourth', () => {
    expect(script).toContain("$script:Passed = 'passed'");
    expect(script).toContain("$script:Failed = 'failed'");
    expect(script).toContain("$script:Blocked = 'blocked'");
    // The refusal is in the constructor rather than in the writer, so a row that is neither of the three cannot exist to be written.
    expect(script).toContain('a qualification row has three states');
  });

  it('never lets a pass rest on a statement of need', () => {
    // The one mistake a record like this must not make: `passed` beside "needs a scanner". The rule is in the constructor, and the cases prove it both
    // ways - a real pass is accepted, and a pass whose evidence is a need is refused.
    expect(script).toContain("StartsWith('needs')");
    expect(cases).toContain('a row cannot say passed while its evidence says what it needs');
    expect(cases).toContain('and a pass with real evidence is accepted');
    // And the same rule over the rows the script actually writes, read out of the file: the constructor cases alone passed against a scanner row put
    // back as `passed`, because those cases build rows of their own and never the mutated one. The first run of `-ProveItBites` on a runner is what
    // showed it.
    expect(cases).toContain('function Get-RowTable');
    expect(cases).toContain('no row says passed while its evidence says what it needs');
  });

  it('records the build, because a row without its build belongs to no release', () => {
    expect(script).toContain('## The build this record belongs to');
    expect(script).toContain('| Commit | ');
    expect(script).toContain('| Version recorded by the installation | ');
    // Supplied rather than read from a checkout: the checkout the harness runs from need not be the one that was installed.
    expect(script).toContain('[string]$Commit = ');
    expect(script).toContain('no -Commit was given, and a row without its build is worth little');
  });

  it('writes what it ran and what it saw for every row', () => {
    expect(script).toContain('| Row | Qualifies | State | What was run | What it saw |');
    expect(script).toContain("$lines.Add('| ' + $row.id + ' | ' + $row.qualifies + ' | **' + $row.state + '** | ' + $row.ran + ' | ' + $row.saw + ' |')");
    // Every row carries a `-Ran`, including the ones that ran nothing: a row without it cannot be told apart from one that was skipped.
    const rows = script.match(/-Id 'T02\d-[A-Z]\d'/g) ?? [];
    expect(rows.length).toBeGreaterThanOrEqual(13);
    expect((script.match(/-Ran /g) ?? []).length).toBeGreaterThanOrEqual(rows.length - 1);
  });

  it('is pure ASCII, declares the PowerShell a clinic has, and runs nothing when it is loaded', () => {
    expect([...script].every((character) => character.charCodeAt(0) < 128)).toBe(true);
    expect([...cases].every((character) => character.charCodeAt(0) < 128)).toBe(true);
    expect(script.startsWith('#Requires -Version 5.1')).toBe(true);
    expect(cases.startsWith('#Requires -Version 5.1')).toBe(true);
    // The guard is what lets the cases dot-source the file without measuring the machine they run on.
    expect(script).toContain("if ($MyInvocation.InvocationName -ne '.') {");
  });

  it('assigns to no name that differs from a script parameter only by case', () => {
    // PowerShell does not distinguish `$mutant` from `-Mutant`, so a local of that name inside the file that declares the parameter writes the validated
    // parameter and the run dies at that line - which is what #1082's second mutant did on its first CI run, and the `$account` clobber of #1042 before
    // it. Only the script-level `param()` block is read: a function's own parameter does not collide with a variable in another function.
    const parameterNames = (file: string): string[] => {
      const start = file.indexOf('param(');
      const end = file.indexOf('\n)', start);
      return [...file.slice(start, end).matchAll(/\[(?:string|switch|int|bool)\]\$([A-Za-z_][A-Za-z0-9_]*)/g)].map((match) => match[1]);
    };
    const collisions = (file: string): string[] => {
      const names = parameterNames(file);
      const found: string[] = [];
      for (const line of file.split('\n')) {
        for (const match of line.matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/g)) {
          const written = match[1];
          if (names.includes(written)) continue;
          if (names.some((name) => name.toLowerCase() === written.toLowerCase())) found.push(line.trim());
        }
      }
      return found;
    };
    for (const name of ['qualify-clinic.ps1', 'test-qualify-clinic.ps1', 'measure-install.ps1', 'test-measure-install.ps1']) {
      const file = fs.readFileSync(path.join(ROOT, 'deploy/windows/qualify', name), 'utf8');
      expect({ file: name, collisions: collisions(file) }).toEqual({ file: name, collisions: [] });
    }
  });

  it('does not end a step that runs a failing mode with the child exit code', () => {
    // A runner ends a pwsh step with `exit $LASTEXITCODE`. So a step whose whole point is a child that exits 1 - the mutant runs here - fails itself
    // unless it says `exit 0` at the end, and the failure reads as the mutant not biting. It has now cost three rounds in three files, this step among
    // them, so the rule is checked rather than remembered: every step that runs a mutant ends with `exit 0`.
    //
    // What this case proves, and it is less than it looks: that the success exit is present and last in the run body. It does not prove that every failure
    // path inside the body stops before that line - a `throw` or a `break` between two checks would not be seen here. The Windows lane is what proves that
    // half, because it is the only place the body runs.
    const steps = workflow.split(/\n(?=      - name: )/).filter((step) => step.includes('-ProveItBites') || step.includes('-Mutant'));
    expect(steps.length).toBeGreaterThan(0);
    // The `run: |` body only: the comment block above the next step belongs to that step, and a trailing comment here would read as the last statement.
    const runBody = (step: string): string[] => {
      const lines = step.slice(step.indexOf('run: |')).split('\n').slice(1);
      const body: string[] = [];
      for (const line of lines) {
        if (line.trim() !== '' && !line.startsWith('          ')) break;
        body.push(line);
      }
      return body;
    };
    for (const step of steps) {
      const name = step.match(/- name: (.+)/)?.[1]?.trim() ?? 'a step with no name';
      const last = runBody(step).filter((line) => line.trim() !== '').at(-1)?.trim();
      expect({ name, last }).toEqual({ name, last: 'exit 0' });
    }
  });

  it('is run by the Windows setup lane, and shown to bite', () => {
    expect(workflow).toContain('-File deploy\\windows\\qualify\\test-qualify-clinic.ps1');
    expect(workflow).toContain('-File deploy\\windows\\qualify\\test-qualify-clinic.ps1 -ProveItBites');
    expect(cases).toContain('[switch]$ProveItBites');
    // The mutant is one row put back as passed with its need left in place, and the case that must catch it is named.
    expect(cases).toContain("T024-S1");
    expect(cases).toContain('the defect could not be put back');
    // And the exit is inverted under -ProveItBites, as `test-firewall-rule.ps1` inverts it: a mutant run that exits 1 makes the workflow report "does
    // not bite" about a case that did. A failing case also has to print its count, which an Int32 on the left of `+` cannot.
    expect(cases).toContain('if ($ProveItBites) {');
    expect(cases).toContain('the cases held against the mutant: they cannot see the defect they exist for');
    expect(cases).toContain('the cases bite: ');
    // And "something failed" is not the proof: the case the mutant exists to break has to be one of the ones that failed, or an environment fault reads
    // as a proof of the cases.
    expect(cases).toContain('$script:failedNames += $Name');
    expect(cases).toContain('$script:failedNames -notcontains $expected');
    expect(cases).toContain("$expected = 'no row says passed while its evidence says what it needs'");
    expect(cases).toContain('$script:failures.ToString()');
    // And that guard is executed, not described: a second defect breaks a different case, so the run has to exit 1 and name the case it broke. Without
    // it, the "not the one this switch exists to prove" branch is a sentence nothing has ever run.
    expect(cases).toContain("[ValidateSet('scanner', 'summary', 'state', 'passed-first')]");
    expect(cases).toContain("if ($Mutant -eq 'scanner') {");
    expect(cases).toContain('the summary counts every row as a pass');
    expect(workflow).toContain('-File deploy\\windows\\qualify\\test-qualify-clinic.ps1 -ProveItBites -Mutant summary');
    // And the row whose state comes from a variable: the mutant makes it resolve to `passed` above evidence that says what it needs, so it only fails if the
    // case reads the variable instead of skipping the row.
    expect(workflow).toContain('-File deploy\\windows\\qualify\\test-qualify-clinic.ps1 -ProveItBites -Mutant state');
    expect(cases).toContain("elseif ($Mutant -eq 'state') {");
    // And the row written the other way round: `passed` first, a conditional `failed` after it. The rule has to take any assignment that can pass the row,
    // or the last one wins and a row that could be passed with `needs` evidence is never checked.
    expect(workflow).toContain('-File deploy\\windows\\qualify\\test-qualify-clinic.ps1 -ProveItBites -Mutant passed-first');
    expect(cases).toContain("elseif ($Mutant -eq 'passed-first') {");
    expect(cases).toContain('$anyPassed');
    expect(cases).toContain('no row takes its state from a variable the case cannot read');
    expect(cases).toContain('$lastState');
    expect(workflow).toContain("if ($LASTEXITCODE -ne 1) { throw ('the guard did not fire");
    expect(workflow).toContain('not the one this switch exists to prove');
    expect(workflow).toContain('the summary counts each state');
  });
});
