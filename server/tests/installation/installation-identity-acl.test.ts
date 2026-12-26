import { assertKeyFileAclClosed, hardenKeyFile, keyFileAclGrants, KeyFileAclUnprotected } from '../../src/shared/installation-identity/installation-identity.acl';

/**
 * T031-03, #805: the private key's ACL on Windows. A Linux CI run cannot observe this gap - `mode: 0o600` works here - so the Windows path is
 * exercised through the injected platform and command runner rather than being left to the machine the key actually lives on.
 */
describe('the installation identity key file ACL (#805)', () => {
  it('applies an ACL on Windows: inheritance off, then the three principals by SID', () => {
    const calls: Array<{ command: string; args: string[] }> = [];
    const applied = hardenKeyFile('C:\\Clinic\\Secrets\\identity.key', {
      platform: 'win32',
      env: { USERDOMAIN: 'CLINIC', USERNAME: 'installer' },
      run: (command, args) => {
        calls.push({ command, args });
        return 'Successfully processed 1 files.';
      },
    });

    expect(applied).toBe(true);
    expect(calls[0]).toEqual({
      command: 'icacls',
      args: [
        'C:\\Clinic\\Secrets\\identity.key',
        '/inheritance:r',
        '/grant:r',
        '*S-1-5-32-544:F',
        '*S-1-5-18:F',
        'CLINIC\\installer:F',
      ],
    });
  });

  it('reads the ACL back instead of trusting the exit code', () => {
    const calls: string[][] = [];
    hardenKeyFile('C:\\Clinic\\Secrets\\identity.key', {
      platform: 'win32',
      env: {},
      run: (command, args) => {
        calls.push(args);
        return 'C:\\Clinic\\Secrets\\identity.key BUILTIN\\Administrators:(F)';
      },
    });

    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual(['C:\\Clinic\\Secrets\\identity.key']);
  });

  it('refuses a read-back that says Everyone can read the key', () => {
    expect(() =>
      hardenKeyFile('C:\\Clinic\\Secrets\\identity.key', {
        platform: 'win32',
        env: {},
        run: (command, args) => (args.includes('/inheritance:r') ? '' : 'identity.key Everyone:(R)'),
      })
    ).toThrow(KeyFileAclUnprotected);
  });

  it('refuses BUILTIN\\Users in the read-back', () => {
    expect(() => assertKeyFileAclClosed('identity.key BUILTIN\\Users:(R)', 'identity.key')).toThrow(/BUILTIN\\Users/);
  });

  it('does nothing off Windows, where the file mode is the protection', () => {
    let ran = false;
    const applied = hardenKeyFile('/var/lib/clinic/identity.key', {
      platform: 'linux',
      run: () => {
        ran = true;
        return '';
      },
    });

    expect(applied).toBe(false);
    expect(ran).toBe(false);
  });

  it('names the minting account only when the environment holds one', () => {
    expect(keyFileAclGrants({})).toEqual(['*S-1-5-32-544:F', '*S-1-5-18:F']);
    expect(keyFileAclGrants({ USERDOMAIN: 'CLINIC', USERNAME: 'installer' })).toContain('CLINIC\\installer:F');
  });
});
