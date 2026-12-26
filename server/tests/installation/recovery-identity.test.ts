import fs from 'fs';
import path from 'path';
import { recoveryIdentityVerdict } from '../../src/shared/installation-identity/installation-identity.rules';

/**
 * 079 WP-04 T031-04 (G12, OPS-05): what a recovery point's identity means on the machine being restored.
 *
 * The cases that matter are the two that are not `match`, because they are the ones a restore produces and nobody notices: an archive written by
 * another installation, and a machine that holds an identity without the key that proves it. The second is the state a dump restored without its
 * key file produces - the installation serves reads and can prove nothing - so it is a failure of the run rather than a note.
 */
describe('the identity a recovery point was written under (T031-04)', () => {
  it('matches when the archive names this installation and the key is here', () => {
    expect(recoveryIdentityVerdict({ manifestIdentifier: 'a'.repeat(32), localIdentifier: 'a'.repeat(32), keyFilePresent: true })).toBe('match');
  });

  it('names a different installation rather than refusing the restore', () => {
    // A clinic moving onto new hardware restores an archive written by the old installation. That is T132's decision, not this check's - but the
    // operator has to see it before activating.
    expect(recoveryIdentityVerdict({ manifestIdentifier: 'a'.repeat(32), localIdentifier: 'b'.repeat(32), keyFilePresent: true })).toBe('different');
  });

  it('reports that this machine cannot prove itself when the identity is here and the key is not', () => {
    expect(recoveryIdentityVerdict({ manifestIdentifier: 'a'.repeat(32), localIdentifier: 'a'.repeat(32), keyFilePresent: false })).toBe('no-key');
  });

  it('has nothing to compare when either side carries no identity', () => {
    expect(recoveryIdentityVerdict({ manifestIdentifier: null, localIdentifier: 'a'.repeat(32), keyFilePresent: true })).toBe('no-identity');
    expect(recoveryIdentityVerdict({ manifestIdentifier: 'a'.repeat(32), localIdentifier: null, keyFilePresent: true })).toBe('no-identity');
    expect(recoveryIdentityVerdict({ manifestIdentifier: null, localIdentifier: null, keyFilePresent: false })).toBe('no-identity');
  });

  it('does not read the key as present just because a path was passed', () => {
    // The verdict takes the answer, not the argument: a path that does not exist is not a key. The caller is what turns a path into this boolean.
    expect(recoveryIdentityVerdict({ manifestIdentifier: 'a'.repeat(32), localIdentifier: 'a'.repeat(32), keyFilePresent: false })).not.toBe('match');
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
