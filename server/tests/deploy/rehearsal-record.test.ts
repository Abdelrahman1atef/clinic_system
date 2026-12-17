import { spawnSync } from 'child_process';
import path from 'path';

/**
 * T040-01 (079 WP-05): the recovery rehearsal's record, against the §19.4 objectives.
 *
 * The property that matters is that the record cannot claim more than the rehearsal measured: an objective with no number is rendered
 * NOT MEASURED and fails the record, a FAIL is kept rather than dropped, and a record with no objectives at all is refused. A rehearsal that
 * prints PASS is a claim; this is the evidence, so the failure modes here are the point.
 */
const SCRIPT = path.resolve(__dirname, '../../../deploy/backup/rehearsal-record.sh');

const run = (input: string, args: string[] = []) =>
  spawnSync('sh', [SCRIPT, ...args], { input, encoding: 'utf8' });

const ROWS = [
  'Local healthy RPO|<= 1 hour|12 minutes|PASS|newest dump 20261217T020000Z, restore started 12 minutes later',
  'Reference recovery time|<= 4 hours|420s|PASS|START_RESTORE to restore.sh exit',
  'Missing referenced files|Zero|0|PASS|every file compared byte for byte',
  'Unreconciled financial totals|Zero|0|PASS|verify-restore compared the restored totals',
  'Duplicate external submissions|Zero|no live submission path|PASS|no provider is submitted to in this build',
  'Confirmed incorrect recovery success|Zero|0|PASS|every check failed loudly',
].join('\n');

describe('rehearsal-record.sh writes the evidence, and cannot overstate it', () => {
  it('renders one row per objective and passes when every verdict is PASS', () => {
    const r = run(ROWS);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('| Local healthy RPO | <= 1 hour | 12 minutes | PASS |');
    expect(r.stdout).toContain('| Confirmed incorrect recovery success | Zero | 0 | PASS |');
    expect(r.stdout).toContain('**Result: PASSED**');
  });

  it('keeps a FAIL and exits non-zero, because a failed rehearsal is the evidence', () => {
    const r = run(ROWS.replace('|420s|PASS|', '|7200s|FAIL|'));
    expect(r.status).not.toBe(0);
    expect(r.stdout).toContain('| Reference recovery time | <= 4 hours | 7200s | FAIL |');
    expect(r.stdout).toContain('**Result: FAILED**');
    expect(r.stdout).toContain('the failures are the evidence');
  });

  it('refuses to call an unmeasured objective a pass', () => {
    const r = run(ROWS.replace('Duplicate external submissions|Zero|no live submission path|PASS|no provider is submitted to in this build',
      'Duplicate external submissions|Zero|||the prototype submits nothing external'));
    expect(r.status).not.toBe(0);
    expect(r.stdout).toContain('| Duplicate external submissions | Zero | — | NOT MEASURED |');
    expect(r.stdout).toContain('an objective nobody');
  });

  it('never turns a measurement into a verdict', () => {
    // The defect this guards: the row below supplies a number and an evidence sentence but no verdict, and the record used to render it PASS -
    // a claim that verify-restore said OK on a run where it never printed OK. A number is evidence, not a judgement.
    const r = run(ROWS.replace('Unreconciled financial totals|Zero|0|PASS|verify-restore compared the restored totals',
      'Unreconciled financial totals|Zero|0||verify-restore compared the restored totals and exited OK'));
    expect(r.status).not.toBe(0);
    expect(r.stdout).toContain('| Unreconciled financial totals | Zero | 0 | NO VERDICT |');
    expect(r.stdout).not.toContain('| Unreconciled financial totals | Zero | 0 | PASS |');
    expect(r.stdout).toContain('**Result: FAILED**');
  });

  it('fails on a verdict it does not recognise instead of reading it as a pass', () => {
    const r = run(ROWS.replace('|420s|PASS|', '|420s|pass|'));
    expect(r.status).not.toBe(0);
    expect(r.stdout).toContain('| Reference recovery time | <= 4 hours | 420s | INVALID (pass) |');
  });

  it('refuses a record with no objectives in it', () => {
    const r = run('# only a comment\n\n');
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('no objectives');
  });

  it('emits the same rows as JSON for a machine to read', () => {
    const r = run(ROWS, ['--json']);
    expect(r.status).toBe(0);
    const parsed = JSON.parse(r.stdout) as { objectives: { objective: string; verdict: string }[]; result: string };
    expect(parsed.result).toBe('PASSED');
    expect(parsed.objectives).toHaveLength(6);
    expect(parsed.objectives[0]).toMatchObject({ objective: 'Local healthy RPO', verdict: 'PASS' });
  });
});
