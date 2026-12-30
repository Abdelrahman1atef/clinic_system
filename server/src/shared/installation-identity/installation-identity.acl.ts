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
  recoveryRegistered?: () => boolean;
}

const defaults: KeyFileAclDeps = {
  platform: process.platform,
  run: (command, args) => execFileSync(command, args, { encoding: 'utf8' }),
  env: process.env,
  // `sc query <name>` answers 0 when the service exists and non-zero when it does not, in every language Windows speaks.
  recoveryRegistered: () => {
    try {
      execFileSync('sc', ['query', 'clinic-recovery'], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  },
};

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
  const { platform, run, env, recoveryRegistered } = { ...defaults, ...deps };
  if (platform !== 'win32') return false;
  // The set is decided before anything runs, from whether the service exists - not from what `icacls` says when it cannot resolve a name. A machine
  // that has not registered the recovery service gets the set without it, and the recovery installer grants the entry on the file afterwards. A
  // machine that has the service gets it in the set, and a refusal there is a failure of the command that protects the key: it throws.
  const registered = recoveryRegistered ? recoveryRegistered() : true;
  const grants = keyFileAclGrants(env).filter((g) => registered || !g.startsWith(RECOVERY_ACCOUNT));
  run('icacls', [keyFile, '/inheritance:r', '/grant:r', ...grants]);
  const acl = run('icacls', [keyFile]);
  assertKeyFileAclClosed(acl, keyFile);
  if (registered) assertKeyFileReadableByRecovery(acl, keyFile);
  return true;
};

/**
 * The check that would have caught the defect this fixes: the file's own ACL names the recovery account with read rights. A directory-level check
 * passing while the file refuses is the whole failure mode - `icacls` on the directory cannot see the file's explicit entries.
 */
export const assertKeyFileReadableByRecovery = (acl: string, path: string, expected: readonly string[] = [RECOVERY_ACCOUNT]): void => {
  // A localized Windows renders `NT SERVICE\\clinic-recovery` in its own language, so the check accepts the service SID as well when the caller knows
  // it - the same value `instance-acl.ps1` resolves before it writes the grant. Matching on the English name alone would report a correctly granted
  // file as ungranted on exactly the machines this change is for.
  const names = expected.map((entry) => entry.replace(/^\*/, '').toLowerCase());
  const line = acl
    .split(/\r?\n/)
    .find((entry) => names.some((name) => entry.toLowerCase().includes(name)) || /clinic-recovery|S-1-5-80-/i.test(entry));
  if (!line || !/\(R\)|\(RX\)|:R\b|READ/i.test(line)) {
    throw new KeyFileAclUnprotected(`${path} does not grant the recovery service read access (${expected.join(', ')}): the restore would fail with EPERM`);
  }
};
