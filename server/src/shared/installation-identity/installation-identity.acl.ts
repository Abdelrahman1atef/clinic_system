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
}

const defaults: KeyFileAclDeps = {
  platform: process.platform,
  run: (command, args) => execFileSync(command, args, { encoding: 'utf8' }),
  env: process.env,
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
  const { platform, run, env } = { ...defaults, ...deps };
  if (platform !== 'win32') return false;
  const grants = keyFileAclGrants(env);
  const withoutRecovery = grants.filter((g) => !g.startsWith(RECOVERY_ACCOUNT));
  let recoveryGranted = true;
  try {
    run('icacls', [keyFile, '/inheritance:r', '/grant:r', ...grants]);
  } catch (err) {
    // One failure is expected and one is not, and they must not be handled the same way. A service SID cannot be resolved before its service object
    // exists, and on a fresh machine the mint runs in step 10 while the recovery service is registered later - that is the expected case, and the
    // recovery installer grants the entry on the file once the account exists. Any other refusal is a real failure of the command that protects the
    // key, and swallowing it would write a file whose ACL nobody checked.
    if (!isUnresolvedAccount(err)) throw err;
    run('icacls', [keyFile, '/inheritance:r', '/grant:r', ...withoutRecovery]);
    recoveryGranted = false;
  }
  const acl = run('icacls', [keyFile]);
  assertKeyFileAclClosed(acl, keyFile);
  // Only where the entry was actually asked for: on a machine without the recovery service there is nothing to read it yet, and the recovery
  // installer's own grant is what puts it there.
  if (recoveryGranted) assertKeyFileReadableByRecovery(acl, keyFile);
  return true;
};

/**
 * The one refusal that means "this account does not exist on this machine yet", as opposed to a command that failed for a reason worth stopping for.
 * `icacls` says it with a mapping message and a Win32 error, in English on every locale the installer supports for its own messages - and the text is
 * only ever used to decide between a retry and a throw, never to report success.
 */
const isUnresolvedAccount = (err: unknown): boolean => {
  const message = err instanceof Error ? err.message : String(err);
  return /No mapping between account names and security IDs|1332|account name is not a valid user or group name/i.test(message);
};

/**
 * T031-03 / #1138: the recovery service may read the key file, and only read it. Used by the recovery installer after its service is registered -
 * the one moment the account can be resolved - and it adds an entry rather than replacing the set, so whatever the mint wrote stays.
 */
export const grantKeyFileReader = (keyFile: string, deps: Partial<KeyFileAclDeps> = {}): boolean => {
  const { platform, run } = { ...defaults, ...deps };
  if (platform !== 'win32') return false;
  run('icacls', [keyFile, '/grant', `${RECOVERY_ACCOUNT}:R`]);
  return true;
};

/**
 * The check that would have caught the defect this fixes: the file's own ACL names the recovery account with read rights. A directory-level check
 * passing while the file refuses is the whole failure mode - `icacls` on the directory cannot see the file's explicit entries.
 */
export const assertKeyFileReadableByRecovery = (acl: string, path: string): void => {
  const line = acl.split(/\r?\n/).find((entry) => /clinic-recovery/i.test(entry));
  if (!line || !/\(R\)|\(RX\)|:R\b|READ/i.test(line)) {
    throw new KeyFileAclUnprotected(`${path} does not grant NT SERVICE\\clinic-recovery read access: the restore would fail with EPERM`);
  }
};
