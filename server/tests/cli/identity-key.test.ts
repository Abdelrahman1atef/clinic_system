import {
  identityKeyCandidates,
  resolveIdentityKeyFile,
  statedIdentityKey,
} from '../../src/shared/installation-identity/identity-key';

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

const only = (...present: string[]) => (candidate: string) => present.includes(candidate);

describe("where this machine's identity key is", () => {
  it('reads the key where the installer mints it, on Windows', () => {
    const resolved = resolveIdentityKeyFile({ platform: 'win32', cliDir: WINDOWS_CLI, exists: only(MINTED) });
    expect(resolved).toBe('C:\\ProgramData\\Kelancare\\keys\\identity.key');
  });

  it('still finds a key minted beside the app, so an installation older than #1156 keeps working', () => {
    const resolved = resolveIdentityKeyFile({ platform: 'win32', cliDir: WINDOWS_CLI, exists: only(BESIDE_APP) });
    expect(resolved).toBe(BESIDE_APP);
  });

  it('prefers the minted key when both are on the machine', () => {
    const resolved = resolveIdentityKeyFile({ platform: 'win32', cliDir: WINDOWS_CLI, exists: only(MINTED, BESIDE_APP) });
    expect(resolved).toBe(MINTED);
  });

  it('honours a %ProgramData% the environment moved', () => {
    const resolved = resolveIdentityKeyFile({
      platform: 'win32',
      cliDir: WINDOWS_CLI,
      programData: 'D:\\Clinic Data',
      exists: only('D:\\Clinic Data\\Kelancare\\keys\\identity.key'),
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
      exists: only(MINTED),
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
      exists: only(MINTED),
    });
    expect(resolved).toBe('/mounted/identity.key');
  });

  it('says nothing when no key exists anywhere, rather than naming a path that is not there', () => {
    expect(resolveIdentityKeyFile({ platform: 'win32', cliDir: WINDOWS_CLI, exists: () => false })).toBeUndefined();
    expect(resolveIdentityKeyFile({ platform: 'linux', cliDir: '/app/dist/cli', exists: () => false })).toBeUndefined();
  });

  it('lists the Windows candidates most-current first', () => {
    expect(identityKeyCandidates({ platform: 'win32', cliDir: WINDOWS_CLI })).toEqual([MINTED, BESIDE_APP]);
  });
});
