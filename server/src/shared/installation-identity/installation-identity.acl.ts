import { execFileSync } from 'child_process';

/**
 * T031-03, #805: the private key's protection on Windows.
 *
 * `writeFileSync(..., { mode: 0o600 })` sets POSIX permission bits, and NTFS ignores them: the file gets whatever ACL it inherits from the
 * directory it is written into, which on the clinic's machine is not "only this account may read it". This is the key the update gate trusts,
 * so the mode alone is not the claim the code appears to make.
 *
 * The ACL is the one `deploy/windows/native/instance-acl.ps1` uses for the other secret-bearing files, narrowed to one file: inheritance off,
 * Administrators, SYSTEM and the account that minted the key. The principals are written as well-known SIDs because `Administrators` and
 * `SYSTEM` are localised names on a non-English Windows. The result is read back and checked - `icacls`'s exit code says the command ran, not
 * that the grant landed (#741's review finding).
 */
const ADMINISTRATORS = '*S-1-5-32-544';
const SYSTEM = '*S-1-5-18';

/**
 * T031-03 / #1138: the account the restore runs as. It is the one reader this file has besides the installer, and it is named here rather than
 * passed in because it is a fact about the installation, not about the caller: `install-recovery-service.ps1` registers the service under exactly
 * this name.
 */
export const RECOVERY_ACCOUNT = 'NT SERVICE\\clinic-recovery';

export interface KeyFileAclDeps {
  platform: NodeJS.Platform;
  /** Runs a command and returns its stdout. Injected so the Windows path is exercised on a Linux CI run. */
  run: (command: string, args: string[]) => string;
  env: NodeJS.ProcessEnv;
  /**
   * Whether the recovery service is registered on this machine. Decided from **state**, never from the text `icacls` prints: a clinic runs Arabic
   * Windows, and an installer whose behaviour depends on the operating system's display language is not one we can ship. The default asks `sc query`,
   * which answers with an exit code.
   */
  /**
   * Whether the recovery service exists: `registered`, `absent` (Windows answered 1060, "the service does not exist"), or `unknown` for any other
   * refusal - a permissions failure or a damaged service database is not a service that is not installed, and treating the two alike writes an ACL
   * nobody checked.
   */
  recoveryState?: () => 'registered' | 'absent' | 'unknown';
  /** The service's own SID (`sc showsid`). One of the two forms the read-back accepts. */
  recoverySid?: () => string;
  /** The account name the service is registered under, which `icacls` may print instead of the SID. The other accepted form. */
  recoveryName?: (sid: string) => string;
}

const defaults: KeyFileAclDeps = {
  platform: process.platform,
  run: (command, args) => execFileSync(command, args, { encoding: 'utf8' }),
  env: process.env,
  // `sc query <name>` answers 0 when the service exists, 1060 when it does not, and something else when the query itself failed - in every language
  // Windows speaks, because this is an exit code and not a message.
  recoveryState: () => {
    try {
      execFileSync('sc', ['query', 'clinic-recovery'], { stdio: 'ignore' });
      return classifyServiceQuery(0);
    } catch (err) {
      return classifyServiceQuery((err as { status?: number }).status);
    }
  },
  recoverySid: () => {
    const output = execFileSync('sc', ['showsid', 'clinic-recovery'], { encoding: 'utf8' });
    const match = output.match(/S-1-5-80(-\d+){5}/);
    if (!match) throw new Error('sc showsid printed no SID for clinic-recovery');
    return match[0];
  },
  // The account name the machine itself uses for that SID: a localized Windows renders `NT SERVICE\\clinic-recovery` in its own language, so the
  // English constant is not what `icacls` would print. Resolved from the SID by the platform, and empty when it cannot be - the assertion then accepts
  // the SID alone rather than a name nobody verified.
  recoveryName: (sid: string) => {
    try {
      const output = execFileSync(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-Command', `(New-Object System.Security.Principal.SecurityIdentifier('${sid}')).Translate([System.Security.Principal.NTAccount]).Value`],
        { encoding: 'utf8' }
      );
      return output.trim();
    } catch {
      return '';
    }
  },
};

/**
 * The classification of `sc query`, as a pure function so it can be tested where it broke: on a Windows whose messages are not English. `0` is a
 * service that exists, `1060` is one that does not, and every other status - 5 for a refused query, anything else - is a question that could not be
 * answered, which must stop the caller rather than pass for absence.
 */
export const classifyServiceQuery = (status: number | undefined): 'registered' | 'absent' | 'unknown' =>
  status === 0 ? 'registered' : status === 1060 ? 'absent' : 'unknown';

export class KeyFileAclUnprotected extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KeyFileAclUnprotected';
  }
}

/** The grant `icacls` is given: drop inheritance, then name who may read the file. */
export const keyFileAclGrants = (env: NodeJS.ProcessEnv = process.env): string[] => {
  const mintingAccount = [env.USERDOMAIN, env.USERNAME].filter(Boolean).join('\\');
  return [
    `${ADMINISTRATORS}:F`,
    `${SYSTEM}:F`,
    ...(mintingAccount === '' ? [] : [`${mintingAccount}:F`]),
    // Read, never write: the restore has to open this file to prove the data is this machine's, and nothing but the mint writes it. It is in the
    // same set as the rest because `icacls /inheritance:r` on the file cuts every entry the directory granted - which is exactly how a directory
    // grant to the recovery service passed the proof at step 4 and the file still refused with EPERM at step 7.
    `${RECOVERY_ACCOUNT}:R`,
  ];
};

/**
 * A read-back is only a check if it can fail: `Everyone` and `BUILTIN\Users` in the ACL mean the file is readable by anyone who can reach the
 * path, which is the state #805 describes.
 */
export const assertKeyFileAclClosed = (acl: string, path: string): void => {
  const open = acl.split(/\r?\n/).filter((line) => /(Everyone|BUILTIN\\Users)/i.test(line));
  if (open.length > 0) {
    throw new KeyFileAclUnprotected(`${path} is readable by ${open.map((line) => line.trim()).join('; ')}`);
  }
};

/**
 * Applies and checks the ACL on the key file. Off Windows it does nothing: `mode: 0o600` is the protection there, and a no-op is the honest
 * result rather than a claim the platform cannot make.
 */
export const hardenKeyFile = (keyFile: string, deps: Partial<KeyFileAclDeps> = {}): boolean => {
  const { platform, run, env, recoveryState, recoverySid, recoveryName } = { ...defaults, ...deps };
  if (platform !== 'win32') return false;
  // The set is decided before anything runs, from what the service database says - never from the text of a refusal. "Cannot tell" is a failure: a
  // query that was refused is not a service that is not installed, and the difference decides whether the file ends up with the entry the restore
  // needs.
  const state = recoveryState ? recoveryState() : 'registered';
  if (state === 'unknown') {
    throw new KeyFileAclUnprotected(`${keyFile}: could not tell whether the recovery service is registered, so the ACL was not written`);
  }
  const registered = state === 'registered';
  const sid = registered && recoverySid ? recoverySid() : '';
  const name = registered && recoveryName ? recoveryName(sid) : '';
  const recoveryEntry = registered ? `*${sid}:R` : null;
  const grants = keyFileAclGrants(env)
    .filter((g) => !g.startsWith(RECOVERY_ACCOUNT))
    .concat(recoveryEntry ? [recoveryEntry] : []);
  run('icacls', [keyFile, '/inheritance:r', '/grant:r', ...grants]);
  const acl = run('icacls', [keyFile]);
  assertKeyFileAclClosed(acl, keyFile);
  // Two forms and no others: the SID the service resolves to, and the name it is registered under. `icacls` may print either, and a localized Windows
  // prints the name in its own language - which is why the SID is accepted - while a machine that has the account mapped prints the name, which is why
  // that is accepted too. A different service's SID is neither, and a read-back that passes for it would prove nothing about the account that restores.
  // The SID always; the name only when the machine resolved one, because a constructed English name is not what a localized `icacls` prints.
  if (recoveryEntry) assertKeyFileReadableByRecovery(acl, keyFile, name === '' ? [sid] : [sid, name]);
  return true;
};

/**
 * The check that would have caught the defect this fixes: the file's own ACL names the recovery account with read rights. A directory-level check
 * passing while the file refuses is the whole failure mode - `icacls` on the directory cannot see the file's explicit entries.
 */
export const assertKeyFileReadableByRecovery = (acl: string, path: string, expected: readonly string[]): void => {
  // A localized Windows renders `NT SERVICE\\clinic-recovery` in its own language, so the check accepts the service SID as well when the caller knows
  // it - the same value `instance-acl.ps1` resolves before it writes the grant. Matching on the English name alone would report a correctly granted
  // file as ungranted on exactly the machines this change is for.
  const names = expected.map((entry) => entry.replace(/^\*/, '').toLowerCase());
  const line = acl.split(/\r?\n/).find((entry) => names.some((name) => entry.toLowerCase().includes(name)));
  if (!line || !/\(R\)|\(RX\)|:R\b|READ/i.test(line)) {
    throw new KeyFileAclUnprotected(`${path} does not grant the recovery service read access (${expected.join(', ')}): the restore would fail with EPERM`);
  }
};
