import { assertKeyFileAclClosed, assertKeyFileReadableByRecovery, classifyServiceQuery, hardenKeyFile, keyFileAclGrants, KeyFileAclUnprotected } from '../../src/shared/installation-identity/installation-identity.acl';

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
      // The service is registered on this machine, which is what decides the set - not the text of any message.
      recoveryState: () => 'registered' as const,
      recoverySid: () => 'S-1-5-80-1111-2222-3333-4444-5555',
      run: (command, args) => {
        calls.push({ command, args });
        // The write says what `icacls` says; the read-back is the ACL itself, and since #1138 that read-back also has to name the recovery service.
        return args.includes('/inheritance:r')
          ? 'Successfully processed 1 files.'
          : 'C:\\Clinic\\Secrets\\identity.key BUILTIN\\Administrators:(F)\r\n*S-1-5-80-1111-2222-3333-4444-5555:(R)';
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
        '*S-1-5-80-1111-2222-3333-4444-5555:R',
      ],
    });
  });

  it('reads the ACL back instead of trusting the exit code', () => {
    const calls: string[][] = [];
    hardenKeyFile('C:\\Clinic\\Secrets\\identity.key', {
      platform: 'win32',
      recoveryState: () => 'registered' as const,
      recoverySid: () => 'S-1-5-80-1111-2222-3333-4444-5555',
      env: {},
      run: (command, args) => {
        calls.push(args);
        return 'C:\\Clinic\\Secrets\\identity.key BUILTIN\\Administrators:(F)\r\n*S-1-5-80-1111-2222-3333-4444-5555:(R)';
      },
    });

    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual(['C:\\Clinic\\Secrets\\identity.key']);
  });

  it('refuses a read-back that says Everyone can read the key', () => {
    expect(() =>
      hardenKeyFile('C:\\Clinic\\Secrets\\identity.key', {
        platform: 'win32',
      recoveryState: () => 'registered' as const,
      recoverySid: () => 'S-1-5-80-1111-2222-3333-4444-5555',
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
        recoveryState: () => 'registered' as const,
      recoverySid: () => 'S-1-5-80-1111-2222-3333-4444-5555',
        run: (command, args) => (args.includes('/inheritance:r') ? '' : 'identity.key BUILTIN\\Administrators:(F)'),
      })
    ).toThrow(/does not grant/);
  });

  it('names the recovery service read only, never write', () => {
    const grants = keyFileAclGrants({ USERDOMAIN: 'CLINIC', USERNAME: 'installer' });
    expect(grants).toContain('NT SERVICE\\clinic-recovery:R');
    expect(grants.some((g) => g.startsWith('NT SERVICE\\clinic-recovery') && /:(F|M|W)/.test(g))).toBe(false);
  });


  it('decides from whether the service exists, not from what icacls says (#1138)', () => {
    // The refusal text here is deliberately unreadable and in another language: the decision must come from `recoveryRegistered`, so this case passes
    // whatever the operating system would have printed. A clinic runs Arabic Windows; an installer that reads English messages is not shippable.
    const calls: string[][] = [];
    const applied = hardenKeyFile('C:\\Clinic\\Secrets\\identity.key', {
      platform: 'win32',
      env: { USERDOMAIN: 'CLINIC', USERNAME: 'installer' },
      recoveryState: () => 'absent' as const,
      run: (command, args) => {
        calls.push(args);
        return args.includes('/inheritance:r') ? '' : 'identity.key BUILTIN\\Administrators:(F)';
      },
    });
    expect(applied).toBe(true);
    expect(calls[0]).toEqual([
      'C:\\Clinic\\Secrets\\identity.key',
      '/inheritance:r',
      '/grant:r',
      '*S-1-5-32-544:F',
      '*S-1-5-18:F',
      'CLINIC\\installer:F',
    ]);
    expect(calls).toHaveLength(2);
  });

  it('throws when the service exists and icacls refuses, rather than guessing', () => {
    expect(() =>
      hardenKeyFile('C:\\Clinic\\Secrets\\identity.key', {
        platform: 'win32',
        env: {},
        recoveryState: () => 'registered' as const,
      recoverySid: () => 'S-1-5-80-1111-2222-3333-4444-5555',
        run: (command, args) => {
          if (args.includes('/inheritance:r')) throw new Error('Zugriff verweigert.');
          return '';
        },
      })
    ).toThrow(/Zugriff verweigert/);
  });

  it('accepts the service SID in the read-back, because a localized Windows renders the name in its own language', () => {
    // German Windows renders the service name in German: the English name is not in the output at all, and only the SID can match.
    expect(() => assertKeyFileReadableByRecovery('NT DIENST\\Klinik-Wiederherstellung:(R)', 'k', ['S-1-5-80-9'])).toThrow(/does not grant/);
    expect(() => assertKeyFileReadableByRecovery('*S-1-5-80-1234-5678:(R)', 'k', ['S-1-5-80-1234-5678'])).not.toThrow();
    // a name that is not the resolved SID is not accepted, however familiar it looks
    expect(() => assertKeyFileReadableByRecovery('*S-1-5-80-1111-2222-3333-4444-5555:(R)', 'k', ['S-1-5-80-9'])).toThrow(/does not grant/);
  });


  it('refuses to guess when the service query itself fails (#1138)', () => {
    // 1060 is "no such service"; anything else is "we could not find out", and writing the ACL anyway would be a file nobody checked.
    expect(() =>
      hardenKeyFile('C:\\Clinic\\Secrets\\identity.key', {
        platform: 'win32',
        env: {},
        recoveryState: () => 'unknown',
        run: () => '',
      })
    ).toThrow(/could not tell/);
  });


  it('accepts the SID form and the resolved name form, and nothing else (#1138)', () => {
    const sid = 'S-1-5-80-1111-2222-3333-4444-5555';
    // What `icacls` prints when the account is mapped: the name it was granted under.
    expect(() => assertKeyFileReadableByRecovery('NT SERVICE\\clinic-recovery:(R)', 'k', [sid, 'NT SERVICE\\clinic-recovery'])).not.toThrow();
    // What it prints when it renders the SID back: the entry itself.
    expect(() => assertKeyFileReadableByRecovery(`*${sid}:(R)`, 'k', [sid, 'NT SERVICE\\clinic-recovery'])).not.toThrow();
    // A different service's SID is neither form, and passing for it would prove nothing about the account that restores.
    expect(() => assertKeyFileReadableByRecovery('*S-1-5-80-9999-8888-7777-6666-5555:(R)', 'k', [sid, 'NT SERVICE\\clinic-recovery'])).toThrow(/does not grant/);
  });


  it('classifies what sc query actually returns (#1138)', () => {
    // The layer that broke on a non-English Windows: the classification itself, not the state it produces.
    expect(classifyServiceQuery(0)).toBe('registered');
    expect(classifyServiceQuery(1060)).toBe('absent');
    expect(classifyServiceQuery(5)).toBe('unknown');
    expect(classifyServiceQuery(undefined)).toBe('unknown');
  });

  it('accepts the name the machine resolved for the SID, not a constructed English one', () => {
    const sid = 'S-1-5-80-1111-2222-3333-4444-5555';
    // A localized Windows renders the name in its own language; the resolved form is what the assertion is given, and it passes.
    expect(() =>
      assertKeyFileReadableByRecovery('NT DIENST\\Klinik-Wiederherstellung:(R)', 'k', [sid, 'NT DIENST\\Klinik-Wiederherstellung'])
    ).not.toThrow();
    // The English constant alone is not accepted when the machine resolved something else.
    expect(() => assertKeyFileReadableByRecovery('NT DIENST\\Klinik-Wiederherstellung:(R)', 'k', [sid, 'NT SERVICE\\clinic-recovery'])).toThrow(/does not grant/);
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
