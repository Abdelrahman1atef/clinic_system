import { LIVE, recoveryRefusal, type InstallationState } from '../../src/shared/installation-state/installation-state.rules';
import { recoveryIdentityVerdict } from '../../src/shared/installation-identity/installation-identity.rules';

/**
 * 079 WP-04 T031-05 (OPS-05 §1.4): a backup taken after the install, restored onto clean hardware, presents the restored identity - and the machine
 * answers reads and refuses writes until it is activated.
 *
 * The two halves were tested apart: `recovery-identity.test.ts` proves the manifest's identifier is compared with the machine's, and the
 * installation-state rules are covered where the middleware uses them. What was not asserted anywhere is the pair as one state, which is what §1.4
 * describes and what an operator actually meets: a restored clinic that reports the right installation and still cannot be written to.
 *
 * A case that tested either half alone would pass while the other was broken - a restored installation that reports a stranger's identity, or one
 * that calls itself live and takes writes against a copy nobody has activated.
 */
const RECOVERED: InstallationState = {
  ...LIVE,
  mode: 'recovered',
  armed_at: new Date('2026-12-27T06:00:00Z'),
  operator: 'operator@clinic.example',
  reason: 'the database would not start',
};

describe('a restored installation (T031-05, OPS-05 §1.4)', () => {
  it('presents the identity it was backed up with, and refuses writes until it is activated', () => {
    const identifier = 'a'.repeat(32);

    // The archive and the machine agree, and the key came with it: this is the installation the backup was taken from.
    expect(recoveryIdentityVerdict({ manifestIdentifier: identifier, localIdentifier: identifier, keyFile: 'present' })).toBe('match');

    // And it is not live: reads answer, writes are refused with the code the client branches on, and the refusal names the step.
    expect(recoveryRefusal(RECOVERED, 'GET')).toBeNull();
    expect(recoveryRefusal(RECOVERED, 'POST')).toEqual({ status: 503, message: 'errors.recovery_mode' });

    // Once activated it is an ordinary installation again.
    const activated: InstallationState = { ...RECOVERED, mode: 'live', activated_at: new Date('2026-12-27T07:00:00Z'), activated_by: 'operator@clinic.example' };
    expect(recoveryRefusal(activated, 'POST')).toBeNull();
  });

  it('does not present a stranger identity as its own', () => {
    // The half a state-only case would miss: the same recovered machine, handed an archive from another installation, is not `match`.
    expect(
      recoveryIdentityVerdict({ manifestIdentifier: 'b'.repeat(32), localIdentifier: 'a'.repeat(32), keyFile: 'present' }),
    ).toBe('different');
  });
});
