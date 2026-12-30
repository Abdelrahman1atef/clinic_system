import { assertKeyFileAclClosed, assertKeyFileReadableByRecovery, grantKeyFileReader, hardenKeyFile, keyFileAclGrants, KeyFileAclUnprotected } from '../../src/shared/installation-identity/installation-identity.acl';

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
        // The write says what `icacls` says; the read-back is the ACL itself, and since #1138 that read-back also has to name the recovery service.
        return args.includes('/inheritance:r')
          ? 'Successfully processed 1 files.'
          : 'C:\\Clinic\\Secrets\\identity.key BUILTIN\\Administrators:(F)\r\nNT SERVICE\\clinic-recovery:(R)';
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
        // #1138: the recovery service is in the set the mint writes. It has to be, because `/inheritance:r` above cuts the entry the Keys directory
        // grants - a directory grant passed its own read-back while the file refused with EPERM, which is the defect this case now records.
        'NT SERVICE\\clinic-recovery:R',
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
        return 'C:\\Clinic\\Secrets\\identity.key BUILTIN\\Administrators:(F)\r\nNT SERVICE\\clinic-recovery:(R)';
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


  it('refuses a read-back whose file ACL has no entry for the recovery service (#1138)', () => {
    // The directory can grant it and the file still refuses: `icacls` on the directory cannot see the file's explicit entries, so this check reads
    // the file's own ACL. A file that passed the Everyone/Users check and still has no recovery entry is the state that produced EPERM in the proof.
    expect(() =>
      hardenKeyFile('C:\\Clinic\\Secrets\\identity.key', {
        platform: 'win32',
        env: {},
        run: (command, args) => (args.includes('/inheritance:r') ? '' : 'identity.key BUILTIN\\Administrators:(F)'),
      })
    ).toThrow(/clinic-recovery/);
  });

  it('still mints on a machine where the recovery service does not exist yet', () => {
    const calls: string[][] = [];
    let first = true;
    const applied = hardenKeyFile('C:\\Clinic\\Secrets\\identity.key', {
      platform: 'win32',
      env: { USERDOMAIN: 'CLINIC', USERNAME: 'installer' },
      run: (command, args) => {
        calls.push(args);
        if (args.includes('/inheritance:r') && first) {
          first = false;
          throw new Error('No mapping between account names and security IDs was done.');
        }
        return 'identity.key BUILTIN\\Administrators:(F)';
      },
    });
    expect(applied).toBe(true);
    // The retry is the same command without the one entry that could not be resolved, and the read-back does not demand it.
    expect(calls[1]).toEqual(['C:\\Clinic\\Secrets\\identity.key', '/inheritance:r', '/grant:r', '*S-1-5-32-544:F', '*S-1-5-18:F', 'CLINIC\\installer:F']);
  });

  it('does not swallow a refusal that is not about the account', () => {
    // A real failure of the command that protects the key has to stop the mint: retrying without an entry would write a file nobody checked.
    expect(() =>
      hardenKeyFile('C:\\Clinic\\Secrets\\identity.key', {
        platform: 'win32',
        env: {},
        run: (command, args) => {
          if (args.includes('/inheritance:r')) throw new Error('Access is denied.');
          return '';
        },
      })
    ).toThrow(/Access is denied/);
  });

  it('names the recovery service read only, never write', () => {
    const grants = keyFileAclGrants({ USERDOMAIN: 'CLINIC', USERNAME: 'installer' });
    expect(grants).toContain('NT SERVICE\\clinic-recovery:R');
    expect(grants.some((g) => g.startsWith('NT SERVICE\\clinic-recovery') && /:(F|M|W)/.test(g))).toBe(false);
  });

  it('grants the entry on the file after the service exists, additively', () => {
    const calls: string[][] = [];
    grantKeyFileReader('C:\\Clinic\\Secrets\\identity.key', {
      platform: 'win32',
      run: (command, args) => {
        calls.push(args);
        return 'Successfully processed 1 files.';
      },
    });
    expect(calls[0]).toEqual(['C:\\Clinic\\Secrets\\identity.key', '/grant', 'NT SERVICE\\clinic-recovery:R']);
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
    // #1138: the recovery service is in the set whether or not the environment names a minting account - it is a fact about the installation, not
    // about who is running the mint - so the empty-environment case now carries it too.
    expect(keyFileAclGrants({})).toEqual(['*S-1-5-32-544:F', '*S-1-5-18:F', 'NT SERVICE\\clinic-recovery:R']);
    expect(keyFileAclGrants({ USERDOMAIN: 'CLINIC', USERNAME: 'installer' })).toContain('CLINIC\\installer:F');
  });
});
