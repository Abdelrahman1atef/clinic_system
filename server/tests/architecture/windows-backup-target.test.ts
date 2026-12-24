import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { workflowText } from './workflows';

/**
 * #610: the runner closes a `shell: pwsh` step with `exit $LASTEXITCODE`, so a step that ends on a native command reports that command's exit code and not
 * its own verdict. The four arrangements ended on `subst Z: /d`, which happens to answer 0.
 *
 * The step is run here rather than read: its own text, taken from the workflow, inside the wrapper the runner puts around it. Only the three commands that
 * touch a Windows machine are stood in for. `pwsh` ships on the runner that executes this suite; where it is missing the cases fail, they do not skip.
 */
const yaml = require('js-yaml') as { safeLoad: (text: string) => unknown };

const stepText = (): string => {
  const workflow = yaml.safeLoad(workflowText('windows-backup-target.yml')) as { jobs: Record<string, { steps: { name?: string; run?: string }[] }> };
  const run = workflow.jobs['backup-target'].steps.find((step) => step.name === 'the four arrangements')?.run;
  if (!run) throw new Error('windows-backup-target.yml has no step named "the four arrangements"');
  return run;
};

/** What `backup-target-check.ps1` answers for each arrangement on the real runner. */
const RIGHT = { 'C:\\clinic-backup': 3, 'D:\\no-such-disk': 2, 'B:\\clinic-backup': 0, 'Z:\\': 4 };

const STAND_INS = `
function New-Item { }
function subst { if ($args -contains '/d') { $global:LASTEXITCODE = [int]$env:LAST_COMMAND_EXIT } else { $global:LASTEXITCODE = 0 } }
function powershell { $global:LASTEXITCODE = [int]($env:ANSWERS | ConvertFrom-Json).($args[-1]) }
`;

const runStep = (answers: Record<string, number>, lastCommandExit: number) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-target-step-'));
  try {
    const file = path.join(dir, 'step.ps1');
    // The runner's own first and last lines for `shell: pwsh`, around the step's text.
    fs.writeFileSync(file, `$ErrorActionPreference = 'stop'\n${STAND_INS}\n${stepText()}\nif ((Test-Path -LiteralPath variable:\\LASTEXITCODE)) { exit $LASTEXITCODE }\n`);
    const result = spawnSync('pwsh', ['-NoLogo', '-NoProfile', '-Command', `. '${file}'`], {
      encoding: 'utf8',
      env: { ...process.env, ANSWERS: JSON.stringify(answers), LAST_COMMAND_EXIT: String(lastCommandExit) },
    });
    if (result.error) throw result.error;
    return { status: result.status, out: `${result.stdout}${result.stderr}` };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

describe('the backup target step ends on its own verdict (#610)', () => {
  it('is green when all four arrangements answered as they should, whatever the last command exited with', () => {
    const { status, out } = runStep(RIGHT, 1);
    expect(out).toContain('all four arrangements answered as they should');
    expect(status).toBe(0);
  });

  it('is red when an arrangement answered wrongly, although the last command exited 0', () => {
    const { status, out } = runStep({ ...RIGHT, 'C:\\clinic-backup': 0 }, 0);
    expect(out).toContain('expected exit 3, got 0');
    expect(out).not.toContain('all four arrangements answered as they should');
    expect(status).not.toBe(0);
  });
});
