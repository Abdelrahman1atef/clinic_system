import { LIVE, readinessVerdict, type InstallationState } from '../../src/shared/installation-state/installation-state.rules';

/**
 * #1098: readiness has to mean "a save will be accepted".
 *
 * The window it was written for: the installation state is cached in process for 30 seconds, the CLI that arms a recovery is a different process, and
 * `/health/ready` did not ask the state at all - so after a restore it answered `ready` while every write was refused with `errors.recovery_mode`. The
 * route now asks `readStateNow()` (uncached) and hands the answer to this rule, so the two halves are the rule and the read; this file is the rule.
 */

const recovered: InstallationState = {
  ...LIVE,
  mode: 'recovered',
  armed_at: new Date('2026-12-29T06:06:11Z'),
  session_epoch: new Date('2026-12-29T06:06:11Z'),
  operator: 'operator',
  reason: 'restore',
};

describe('readinessVerdict', () => {
  it('is ready only when the installation is live and every dependency answers', () => {
    expect(readinessVerdict(LIVE, [])).toEqual({ ready: true, failing: [] });
  });

  it('is not ready while a recovered installation still refuses writes, and says which state it is in', () => {
    // The defect: every dependency answered and the answer was still "ready" for up to 30 seconds.
    const verdict = readinessVerdict(recovered, []);
    expect(verdict.ready).toBe(false);
    expect(verdict.failing).toEqual(['installation_state']);
  });

  it('is not ready when the state cannot be read, because writes are refused then too', () => {
    const verdict = readinessVerdict({ ...LIVE, mode: 'unknown' }, []);
    expect(verdict.ready).toBe(false);
    expect(verdict.failing).toEqual(['installation_state']);
  });

  it('keeps the dependency list it was given, and adds the state beside it rather than instead of it', () => {
    const verdict = readinessVerdict(recovered, ['database']);
    expect(verdict.failing).toEqual(['database', 'installation_state']);
    expect(readinessVerdict(LIVE, ['redis'])).toEqual({ ready: false, failing: ['redis'] });
  });
});
