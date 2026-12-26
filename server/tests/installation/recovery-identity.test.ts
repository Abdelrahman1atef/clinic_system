import fs from 'fs';
import path from 'path';
import { recoveryIdentityVerdict } from '../../src/shared/installation-identity/installation-identity.rules';

/**
 * 079 WP-04 T031-04 (G12, OPS-05): what a recovery point's identity means on the machine being restored.
 *
 * The cases that matter are the ones that are not `match`, because they are the ones a restore produces and nobody notices: an archive written by
 * another installation, a key file that was offered and is not there, and a run that was given no key file at all. The last two are different
 * questions and used to share one answer, which is how every restore of a minted installation came to end in a failed restore with the copy intact.
 */
describe('the identity a recovery point was written under (T031-04)', () => {
  it('matches when the archive names this installation and the key is here', () => {
    expect(recoveryIdentityVerdict({ manifestIdentifier: 'a'.repeat(32), localIdentifier: 'a'.repeat(32), keyFile: 'present' })).toBe('match');
  });

  it('names a different installation rather than refusing the restore', () => {
    // A clinic moving onto new hardware restores an archive written by the old installation. That is T132's decision, not this check's - but the
    // operator has to see it before activating.
    expect(recoveryIdentityVerdict({ manifestIdentifier: 'a'.repeat(32), localIdentifier: 'b'.repeat(32), keyFile: 'present' })).toBe('different');
  });

  it('reports a key file that was offered and is not there as `no-key`', () => {
    expect(recoveryIdentityVerdict({ manifestIdentifier: 'a'.repeat(32), localIdentifier: 'a'.repeat(32), keyFile: 'missing' })).toBe('no-key');
  });

  it('does not call a counts-only run `no-key`: no key offered is not a machine without one', () => {
    // The defect this holds. `restore.sh` passes no identity key unless the caller gave one, and the old verdict turned that omission into `no-key`,
    // which failed the run - so a good restore of a minted installation reported itself as failed at its last step.
    expect(recoveryIdentityVerdict({ manifestIdentifier: 'a'.repeat(32), localIdentifier: 'a'.repeat(32), keyFile: 'not-offered' })).toBe('not-checked');
    // The identifiers still answer first: a replacement host is a transfer decision whether or not a key was offered.
    expect(recoveryIdentityVerdict({ manifestIdentifier: 'a'.repeat(32), localIdentifier: 'b'.repeat(32), keyFile: 'not-offered' })).toBe('different');
  });

  it('has nothing to compare when either side carries no identity', () => {
    expect(recoveryIdentityVerdict({ manifestIdentifier: null, localIdentifier: 'a'.repeat(32), keyFile: 'present' })).toBe('no-identity');
    expect(recoveryIdentityVerdict({ manifestIdentifier: 'a'.repeat(32), localIdentifier: null, keyFile: 'present' })).toBe('no-identity');
    expect(recoveryIdentityVerdict({ manifestIdentifier: null, localIdentifier: null, keyFile: 'missing' })).toBe('no-identity');
  });

  it('does not read the key as present just because a path was passed', () => {
    // The verdict takes the state of the file, not the fact that a path was passed: a path that does not exist is `missing`, never `present`.
    expect(recoveryIdentityVerdict({ manifestIdentifier: 'a'.repeat(32), localIdentifier: 'a'.repeat(32), keyFile: 'missing' })).not.toBe('match');
  });
});

describe('the check works with the network down (T031-04, G12)', () => {
  it('the rules module imports no network client, so the verdict cannot depend on one', () => {
    // Asserted on the import graph rather than by a comment: a decision that only holds while nobody adds a client is not a property.
    const source = fs.readFileSync(path.resolve(__dirname, '../../src/shared/installation-identity/installation-identity.rules.ts'), 'utf8');
    const imports = [...source.matchAll(/^import .*from '([^']+)';$/gm)].map((match) => match[1]);
    const network = imports.filter((specifier) => /^(https?|net|dns|tls)$|axios|node-fetch|undici/.test(specifier));
    expect({ network, imports }).toEqual({ network: [], imports: ['crypto'] });
  });
});
