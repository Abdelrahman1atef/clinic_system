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
  run('icacls', [keyFile, '/inheritance:r', '/grant:r', ...keyFileAclGrants(env)]);
  assertKeyFileAclClosed(run('icacls', [keyFile]), keyFile);
  return true;
};
