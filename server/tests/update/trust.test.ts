/** 079 (WP-06 slice 1, task 7): the trust file is read and validated, never assumed, and `require_signature: false` is a fault (C1). */
import fs from 'fs';
import path from 'path';

import { evaluateTrustEpoch, isTrustedThumbprint, readTrust } from '../../src/cli/update/trust';
import { makeConfiguration, TRUST_FILE_BODY } from './fixtures';

describe('the trust file (WP-06 slice 1, task 7)', () => {
  it('reads a well-formed file', () => {
    const read = readTrust(makeConfiguration());
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.trust.epoch).toBe(1);
    expect(read.trust.certificate_thumbprints).toEqual(TRUST_FILE_BODY.certificate_thumbprints);
  });

  it('refuses a machine with no trust file, exit 3 (A1)', () => {
    const read = readTrust(makeConfiguration(null));
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe(3);
    expect(read.refusal.message).toBe('no signing certificate is configured on this machine, so no update can be applied');
  });

  it('refuses require_signature: false as a configuration fault rather than honouring it, exit 3 (C1)', () => {
    const read = readTrust(makeConfiguration({ ...TRUST_FILE_BODY, require_signature: false }));
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe(3);
    expect(read.refusal.message).toContain('require_signature is false');
  });

  it.each([
    ['no require_signature', { epoch: 1, certificate_thumbprints: TRUST_FILE_BODY.certificate_thumbprints }, 'does not say whether signatures are required'],
    ['no certificate', { epoch: 1, certificate_thumbprints: [], require_signature: true }, 'names no certificate'],
    ['a thumbprint that is not one', { epoch: 1, certificate_thumbprints: ['not-a-thumbprint'], require_signature: true }, 'is not a thumbprint'],
    ['no epoch', { certificate_thumbprints: TRUST_FILE_BODY.certificate_thumbprints, require_signature: true }, 'does not carry a trust epoch'],
  ])('refuses a file with %s, exit 3', (_label, body, sentence) => {
    const read = readTrust(makeConfiguration(body));
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe(3);
    expect(read.refusal.message).toContain(sentence);
  });

  it('refuses a file that is not JSON, exit 3', () => {
    const dir = makeConfiguration(null);
    fs.writeFileSync(path.join(dir, 'update-trust.json'), 'not json');
    const read = readTrust(dir);
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe(3);
  });

  it('refuses a package signed under an older epoch, exit 4 (A9)', () => {
    const trust = { epoch: 2, certificate_thumbprints: TRUST_FILE_BODY.certificate_thumbprints, require_signature: true };
    expect(evaluateTrustEpoch(1, trust)).toEqual({ code: 4, message: 'the update package was signed under an older trust epoch than this machine accepts' });
    expect(evaluateTrustEpoch(2, trust)).toBeNull();
  });

  it('matches a thumbprint without case or spaces', () => {
    const trust = { epoch: 1, certificate_thumbprints: ['a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'], require_signature: true };
    expect(isTrustedThumbprint('A1B2 C3D4 E5F6 0718 293A 4B5C 6D7E 8F90 1234 5678', trust)).toBe(true);
    expect(isTrustedThumbprint('0000000000000000000000000000000000000000', trust)).toBe(false);
  });
});
