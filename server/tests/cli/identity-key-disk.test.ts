import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { probeKeyFile } from '../../src/shared/installation-identity/identity-key';
import { keyStateOnDisk } from '../../src/shared/installation-identity/identity-key-disk';

/**
 * #1138's second site, 2026-12-30: an operator's `--identity-key` reached `installation-state.repository.ts` through `existsSync`, which answers false
 * for a key inside a directory this process may not traverse. Their review named both sites; this file holds the second one against real files, so
 * the read, the refusal and the state are exercised as the repository runs them rather than through a stub that could agree with a broken reader.
 *
 * The key is generated here rather than checked in: a fixture key in the tree is a private key in the tree, and a key made per run proves the
 * comparison against a key that was actually minted.
 */

const dir = mkdtempSync(path.join(tmpdir(), 'kelancare-keys-'));
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const keyFile = path.join(dir, 'identity.key');
writeFileSync(keyFile, privatePem);

/** A stat that refuses, so the permission branch is readable on a machine where the test user is refused nothing. */
const refused = (code: string) => () => {
  const err = new Error(`${code}: the operating system refused it`) as NodeJS.ErrnoException;
  err.code = code;
  throw err;
};

describe('the key this machine was pointed at, read from the disk', () => {
  it('matches when the file is this installation\'s key', () => {
    expect(keyStateOnDisk({ hasIdentity: true, keyFile, identityPublicKey: publicPem })).toEqual({ state: 'match' });
  });

  it('is a mismatch - another computer - only when a key was read and differs', () => {
    const other = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ type: 'spki', format: 'pem' }).toString();
    expect(keyStateOnDisk({ hasIdentity: true, keyFile, identityPublicKey: other }).state).toBe('mismatch');
  });

  it('is missing when the stated path is not there', () => {
    expect(keyStateOnDisk({ hasIdentity: true, keyFile: path.join(dir, 'not-written.key'), identityPublicKey: publicPem })).toEqual({
      state: 'missing',
    });
  });

  it('is unreadable with a permission problem when the disk refuses the look, not missing', () => {
    // The Windows proof: the key is there, the account is not on the grant, `statSync` answers EACCES. `existsSync` would have said false here and the
    // refusal would have told the operator the machine was never given a key.
    const state = keyStateOnDisk({
      hasIdentity: true,
      keyFile,
      identityPublicKey: publicPem,
      probe: (candidate) => probeKeyFile(candidate, refused('EACCES')),
    });
    expect(state.state).toBe('unreadable');
    expect(state.keyProblem).toBe('permission');
    expect(state.state).not.toBe('missing');
    expect(state.keyError).toContain('permission denied');
  });

  it('is unreadable with a content problem when the file was read and is not a key', () => {
    const garbage = path.join(dir, 'not-a-key.txt');
    writeFileSync(garbage, 'this file is not a private key');
    const state = keyStateOnDisk({ hasIdentity: true, keyFile: garbage, identityPublicKey: publicPem });
    expect(state.state).toBe('unreadable');
    expect(state.keyProblem).toBe('content');
    expect(state.keyError).not.toBe('');
  });

  it('is not-offered when the restored data carries no identity, whatever the disk says', () => {
    expect(keyStateOnDisk({ hasIdentity: false, keyFile, identityPublicKey: '' })).toEqual({ state: 'not-offered' });
    expect(keyStateOnDisk({ hasIdentity: true, keyFile: undefined, identityPublicKey: publicPem })).toEqual({ state: 'not-offered' });
  });

  it('reads the key the repository would read: the private key file, as PEM', () => {
    // Guards the default reader itself: if it stopped reading the file, every case above would still pass on the probe alone.
    expect(createPublicKey(privatePem).export({ type: 'spki', format: 'pem' }).toString()).toBe(publicPem);
    expect(keyStateOnDisk({ hasIdentity: true, keyFile, identityPublicKey: publicPem }).state).toBe('match');
  });
});
