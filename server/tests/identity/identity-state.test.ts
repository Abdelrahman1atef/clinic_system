/**
 * #1138: the four states of an installation's identity, as a decision rather than as a message.
 *
 * The installer's sentences come from these four answers, and the difference between them is the difference between a finished installation, a database
 * that came back from a restore without its key, and a database that was replaced under a key minted for another. `mintRefusal` collapses the middle two
 * into "already exists", which is why this is asked separately.
 */
import { identityState } from '../../src/shared/installation-identity/installation-identity.rules';

describe('an installation identity has four states, and each one is named', () => {
  it('is absent when neither half is there - the ordinary install', () => {
    expect(identityState({ identity: false, keyFile: false })).toBe('absent');
  });

  it('is complete when the row and its key are both there', () => {
    expect(identityState({ identity: true, keyFile: true })).toBe('complete');
  });

  it('is a row without its key - a restore that lost it', () => {
    expect(identityState({ identity: true, keyFile: false })).toBe('row-without-key');
  });

  it('is a key without its row - a database replaced under it', () => {
    expect(identityState({ identity: false, keyFile: true })).toBe('key-without-row');
  });
});
