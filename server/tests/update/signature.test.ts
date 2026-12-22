/** 079 (WP-06 slice 1, task 2): the two signature checks, and the one boundary that keeps them apart from the machine's checks. */
import { evaluateSignature, type SignatureState } from '../../src/cli/update/signature';
import type { UpdateTrust } from '../../src/cli/update/trust';
import { TRUST_FILE_BODY } from './fixtures';

const trust: UpdateTrust = { ...TRUST_FILE_BODY };

describe('the signature checks (WP-06 slice 1, task 2)', () => {
  it('refuses a missing manifest signature, exit 4 (A0)', () => {
    expect(evaluateSignature({ kind: 'manifest-signature-missing' }, trust)).toEqual({
      code: 4,
      message: "the update package's manifest is not signed, and this machine only applies signed updates",
    });
  });

  it('refuses a manifest that does not match its signature, exit 4 (A4)', () => {
    expect(evaluateSignature({ kind: 'manifest-signature-mismatch' }, trust)).toEqual({
      code: 4,
      message: "the update package's manifest does not match its signature",
    });
  });

  it('refuses an unsigned installer, exit 4 (A2)', () => {
    expect(evaluateSignature({ kind: 'installer-unsigned' }, trust)).toEqual({
      code: 4,
      message: 'the update package carries no signature, and this machine only applies signed updates',
    });
  });

  it('refuses a signer this machine does not trust, exit 4 (A3)', () => {
    const state: SignatureState = { kind: 'installer-signed-by', thumbprint: '0000000000000000000000000000000000000000' };
    expect(evaluateSignature(state, trust)).toEqual({
      code: 4,
      message: 'the update package is signed, but not by a certificate this machine trusts',
    });
  });

  it('accepts the signer the trust file names, and only that one', () => {
    expect(evaluateSignature({ kind: 'installer-signed-by', thumbprint: TRUST_FILE_BODY.certificate_thumbprints[0] }, trust)).toBeNull();
  });

  it('refuses an installer changed after signing (HashMismatch), exit 4', () => {
    expect(evaluateSignature({ kind: 'installer-hash-mismatch' }, trust)).toEqual({
      code: 4,
      message: 'the update package carries a signature that does not match its installer, so it was changed after signing',
    });
  });

  it('refuses a signature check that could not finish, and says why, exit 4', () => {
    const refusal = evaluateSignature({ kind: 'installer-signature-error', reason: 'the trust chain could not be built' }, trust);
    expect(refusal?.code).toBe(4);
    expect(refusal?.message).toContain('the trust chain could not be built');
  });
});
