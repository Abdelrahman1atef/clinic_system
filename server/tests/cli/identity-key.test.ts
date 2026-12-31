import { mkdtempSync, mkdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

import {
  identityKeyCandidates,
  keyFileIsPresent,
  probeKeyFile,
  resolveIdentityKeyFile,
  statedIdentityKey,
} from '../../src/shared/installation-identity/identity-key';
import { mintRefusal } from '../../src/shared/installation-identity/installation-identity.rules';

/**
 * #1138 / #1156: the installer mints the identity key with the clinic's data, and this command has to look there.
 *
 * The cases are about the ORDER, because the order is the decision: a resolver that finds some key is not the same as one that finds the key a person
 * meant, and a fall-through that quietly picks a different file is the failure the list exists to prevent. Every case is a pure function of a set of
 * paths, so none of them needs a key, a database or a filesystem.
 */
const WINDOWS_CLI = 'C:\\Program Files\\KelanCare\\Host\\app\\dist\\cli';
const MINTED = 'C:\\ProgramData\\Kelancare\\keys\\identity.key';
const BESIDE_APP = 'C:\\Program Files\\KelanCare\\Host\\app\\keys\\identity.key';

// A probe over a set of paths, so the order can be read without a disk. `unreadable` is the third answer the Windows proof needed.
const present = (...there: string[]) => (candidate: string) => (there.includes(candidate) ? ('present' as const) : ('absent' as const));
const unreadable = (...blocked: string[]) => (candidate: string) => (blocked.includes(candidate) ? ('unreadable' as const) : ('absent' as const));

describe("where this machine's identity key is", () => {
  it('reads the key where the installer mints it, on Windows', () => {
    const resolved = resolveIdentityKeyFile({ platform: 'win32', cliDir: WINDOWS_CLI, probe: present(MINTED) });
    expect(resolved).toBe('C:\\ProgramData\\Kelancare\\keys\\identity.key');
  });

  it('still finds a key minted beside the app, so an installation older than #1156 keeps working', () => {
    const resolved = resolveIdentityKeyFile({ platform: 'win32', cliDir: WINDOWS_CLI, probe: present(BESIDE_APP) });
    expect(resolved).toBe(BESIDE_APP);
  });

  it('prefers the minted key when both are on the machine', () => {
    const resolved = resolveIdentityKeyFile({ platform: 'win32', cliDir: WINDOWS_CLI, probe: present(MINTED, BESIDE_APP) });
    expect(resolved).toBe(MINTED);
  });

  it('honours a %ProgramData% the environment moved', () => {
    const resolved = resolveIdentityKeyFile({
      platform: 'win32',
      cliDir: WINDOWS_CLI,
      programData: 'D:\\Clinic Data',
      probe: present('D:\\Clinic Data\\Kelancare\\keys\\identity.key'),
    });
    expect(resolved).toBe('D:\\Clinic Data\\Kelancare\\keys\\identity.key');
  });

  it('never looks in ProgramData on a POSIX machine, and keeps the derivation the drill mounts', () => {
    const candidates = identityKeyCandidates({ platform: 'linux', cliDir: '/app/dist/cli' });
    expect(candidates).toEqual(['/app/keys/identity.key']);
    expect(candidates.join(' ')).not.toContain('ProgramData');
  });

  it('takes the flag as given, even when no such file is there', () => {
    const resolved = resolveIdentityKeyFile({
      flag: '/keys/identity.key',
      platform: 'win32',
      cliDir: WINDOWS_CLI,
      probe: present(MINTED),
    });
    expect(resolved).toBe('/keys/identity.key');
  });

  it('takes the environment variable when there is no flag, and the flag when there is', () => {
    expect(statedIdentityKey({ env: ' /mounted/identity.key ' })).toBe('/mounted/identity.key');
    expect(statedIdentityKey({ flag: '/flag.key', env: '/mounted/identity.key' })).toBe('/flag.key');
    expect(statedIdentityKey({ flag: '   ', env: '' })).toBeUndefined();
    const resolved = resolveIdentityKeyFile({
      env: '/mounted/identity.key',
      platform: 'win32',
      cliDir: WINDOWS_CLI,
      probe: present(MINTED),
    });
    expect(resolved).toBe('/mounted/identity.key');
  });

  it('says nothing when no key exists anywhere, rather than naming a path that is not there', () => {
    expect(resolveIdentityKeyFile({ platform: 'win32', cliDir: WINDOWS_CLI, probe: () => 'absent' as const })).toBeUndefined();
    expect(resolveIdentityKeyFile({ platform: 'linux', cliDir: '/app/dist/cli', probe: () => 'absent' as const })).toBeUndefined();
  });

  it('lists the Windows candidates most-current first', () => {
    expect(identityKeyCandidates({ platform: 'win32', cliDir: WINDOWS_CLI })).toEqual([MINTED, BESIDE_APP]);
  });

  it('returns a key that is there and unreadable rather than falling through to another file', () => {
    // #1138's Windows proof: the installer minted the key and granted it to the api service; the restore runs as the recovery service, which is not
    // on that grant. `existsSync` answered false there, so the resolver skipped the real key and the refusal told the operator the machine had none.
    // Falling through to the derivation would answer about a different file; the honest answer is the path, and the activation then says it cannot
    // read it and names the account.
    const resolved = resolveIdentityKeyFile({ platform: 'win32', cliDir: WINDOWS_CLI, probe: unreadable(MINTED) });
    expect(resolved).toBe(MINTED);
    expect(resolved).not.toBe(BESIDE_APP);
  });

  it('skips a candidate that is not there and takes the next one', () => {
    expect(resolveIdentityKeyFile({ platform: 'win32', cliDir: WINDOWS_CLI, probe: present(BESIDE_APP) })).toBe(BESIDE_APP);
  });

  it('tells the three answers apart by the code the disk returned, not by whether a boolean found it', () => {
    // Their review asked for EACCES and EPERM to be distinct from ENOENT by name. A code that is neither is reported as unreadable rather than
    // absent, because the wrong answer in that direction hides a key that exists and costs an operator a restore.
    const throws = (code: string) => () => {
      const err = new Error(`${code}: refused`) as NodeJS.ErrnoException;
      err.code = code;
      throw err;
    };
    expect(probeKeyFile('C:\\keys\\identity.key', throws('ENOENT'))).toBe('absent');
    expect(probeKeyFile('C:\\keys\\identity.key', throws('ENOTDIR'))).toBe('absent');
    expect(probeKeyFile('C:\\keys\\identity.key', throws('EACCES'))).toBe('unreadable');
    expect(probeKeyFile('C:\\keys\\identity.key', throws('EPERM'))).toBe('unreadable');
    expect(probeKeyFile('C:\\keys\\identity.key', throws('EIO'))).toBe('unreadable');
    expect(probeKeyFile('C:\\keys\\identity.key', () => ({ ino: 1 }))).toBe('present');
  });

  it('counts a key that is there and unreadable as present, so the mint refuses instead of writing over it', () => {
    // #1138's third site, 2026-12-30: the mint asked `existsSync`, a permission answered false, and the mint's next act is to write a new private key
    // at that path. A clinic whose key is overwritten can never prove itself against the backups taken under the old one, and the refusal it should
    // have got is the one the mint already had.
    expect(keyFileIsPresent('C:\\keys\\identity.key', () => 'unreadable')).toBe(true);
    expect(keyFileIsPresent('C:\\keys\\identity.key', () => 'present')).toBe(true);
    expect(keyFileIsPresent('C:\\keys\\identity.key', () => 'absent')).toBe(false);
    // The decision itself, with a database that has no identity row: only an absent file leaves the mint free to write one.
    expect(mintRefusal({ identity: false, keyFile: keyFileIsPresent('C:\\keys\\identity.key', () => 'unreadable') })).toBe('key-file-exists');
    expect(mintRefusal({ identity: false, keyFile: keyFileIsPresent('C:\\keys\\identity.key', () => 'absent') })).toBeNull();
  });

  it('probes a real path: present for a file, absent for nothing, and the directory itself is not the key', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'kelancare-probe-'));
    const keyFile = path.join(dir, 'identity.key');
    expect(probeKeyFile(keyFile)).toBe('absent');
    writeFileSync(keyFile, 'not a key');
    expect(probeKeyFile(keyFile)).toBe('present');
    expect(probeKeyFile(dir)).toBe('present');
    expect(probeKeyFile(path.join(dir, 'no-such-directory', 'identity.key'))).toBe('absent');
  });
});
