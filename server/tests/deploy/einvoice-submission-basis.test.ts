import { spawnSync } from 'child_process';
import path from 'path';

/**
 * T040-01 (079 WP-05): what the rehearsal may say about duplicate external submissions.
 *
 * `EInvoiceEnvironment` has exactly three values - `sandbox`, `simulation`, `production` (`schema.prisma`) - and the rehearsal reads the set
 * of them that the source database holds. The mapping is a decision about what each one means for the §19.4 objective, so it is a program with
 * tests rather than a `case` inside the rehearsal: an earlier version matched `live`, which no enum value contains, so a `production` unit was
 * reported as "the configuration could not be read" and the live-provider branch never rendered.
 */
const SCRIPT = path.resolve(__dirname, '../../../deploy/backup/einvoice-submission-basis.sh');

const basis = (environments: string) => {
  const r = spawnSync('sh', [SCRIPT, environments], { encoding: 'utf8' });
  const [measured, verdict, evidence] = r.stdout.split('\n');
  return { status: r.status, measured, verdict, evidence };
};

describe('the duplicate-submissions basis follows the enum the database actually has', () => {
  it('treats no unit and a sandbox unit as no live submission path, and says sandbox is a test endpoint', () => {
    for (const environments of ['none', 'sandbox']) {
      const b = basis(environments);
      expect(b.status).toBe(0);
      expect(b.measured).toBe('no live submission path');
      expect(b.verdict).toBe('PASS');
      expect(b.evidence).toContain("test endpoint");
      expect(b.evidence).toContain(environments);
    }
  });

  it('fails on the two values that can submit to the authority', () => {
    for (const environments of ['simulation', 'production']) {
      const b = basis(environments);
      expect(b.status).toBe(0);
      expect(b.measured).toBe('');
      expect(b.verdict).toBe('FAIL');
      expect(b.evidence).toContain('does not count duplicates');
      expect(b.evidence).not.toContain('could not be read');
    }
  });

  it('fails on a mixed set that contains one of them', () => {
    const b = basis('sandbox,simulation');
    expect(b.verdict).toBe('FAIL');
    expect(b.evidence).toContain('does not count duplicates');
  });

  it('says a configuration it could not read was not read, which is a different failure', () => {
    for (const environments of ['query failed', '']) {
      const b = basis(environments);
      expect(b.verdict).toBe('FAIL');
      expect(b.evidence).toContain('could not be read');
      expect(b.evidence).not.toContain('does not count duplicates');
    }
  });
});
