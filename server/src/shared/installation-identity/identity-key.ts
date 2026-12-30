import { statSync } from 'fs';
import path from 'path';

/**
 * Which file holds this installation's identity key, in the order a machine should be asked.
 *
 * The installer mints the key with the clinic's DATA - `%ProgramData%\Kelancare\keys\identity.key` (#1138, #1156) - and not beside the program, because
 * an update replaces the program and must not mint a second identity. Installations that predate that, and the backup drill, keep a key somewhere else,
 * so the answer is a list rather than a constant. The order is the answer to "which of these is the key":
 *
 *   1. `--identity-key` - a person said where it is. Taken as given even when the file is not there: a path that does not exist is the operator's typo,
 *      and the refusal that names the path is the useful answer. Falling through to a different key would answer a question nobody asked, with a key
 *      that is not the one they meant.
 *   2. `IDENTITY_KEY_FILE` - the same statement made once, for a script or a service.
 *   3. `%ProgramData%\Kelancare\keys\identity.key` on Windows - what the installer writes today.
 *   4. `<cli dir>/../../keys/identity.key` - the derivation this command used before #1156, kept last rather than deleted: an installation that already
 *      has its key beside the app keeps working, and the drill, which mounts the key at `/app/keys/identity.key`, resolves exactly as it did.
 *
 * Nothing here reads the key. It decides which file to read, and leaves the reading - and the sentences for a file that is missing or unreadable - to
 * the activation that asks. `exists` and `platform` are injected so the Windows order can be read on a machine that is not Windows, the same way
 * `installation-identity.acl.ts` injects them for the ACL it applies.
 */
export interface IdentityKeyLookup {
  /** `--identity-key`, as typed. */
  flag?: string | undefined;
  /** `IDENTITY_KEY_FILE`, as it came from the environment. */
  env?: string | undefined;
  platform: NodeJS.Platform;
  /** `__dirname` of the command that is asking: the CLI's own directory, which is what the derivation is relative to. */
  cliDir: string;
  /** What the disk says about a candidate. Injected so the decision is a pure function; the default is `probeKeyFile`. */
  probe: (candidate: string) => KeyFileProbe;
  /** `%ProgramData%` on Windows. Injected so a POSIX run can be asked about a Windows-shaped machine. */
  programData?: string | undefined;
}

/**
 * What the disk says about one candidate path: there, not there, or there and this process may not look at it.
 *
 * Three answers rather than a boolean, because on Windows the third one is a state a clinic actually reaches: the installer mints the key with a
 * grant that names the accounts that may read it, and a process running as an account it does not name gets `EACCES` on the directory. `existsSync`
 * swallows that and answers false, so "the key was never written" and "the key is there and I am not allowed to see it" become the same answer -
 * and the refusal then tells an operator their machine was never given a key, when the fix is a grant (#1138's Windows proof, 2026-12-30).
 */
export type KeyFileProbe = 'present' | 'absent' | 'unreadable';

/**
 * `statSync` rather than `existsSync`, so a permission error is a fact rather than a false. `stat` is injectable for the same reason `probe` is
 * injected into the resolver: the classification of `EACCES` has to be readable on a machine where the test user is not refused anything, and a
 * fixture that only works when the suite runs unprivileged would pass here and fail in a container that runs as root.
 */
export const probeKeyFile = (candidate: string, stat: (candidate: string) => unknown = statSync): KeyFileProbe => {
  try {
    stat(candidate);
    return 'present';
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    // Not there, or a path component that is not a directory: both mean this candidate is not a file on this machine.
    if (code === 'ENOENT' || code === 'ENOTDIR') return 'absent';
    // EACCES and EPERM are the ones that matter. Anything else unexpected is reported as unreadable rather than as absent: a wrong answer here
    // either hides a key that exists or blames a machine for a file it has, and both cost an operator a restore.
    return 'unreadable';
  }
};

/**
 * The mint's question about the key file, answered as a probe rather than as a boolean.
 *
 * "May this mint write a private key here?" is answered by an absent file and by nothing else. A key that is there and this account may not stat it is
 * there, and a mint that believes otherwise writes a new private key over the clinic's identity - after which no backup taken under the old key can be
 * proved to belong to this machine. `existsSync` answered false for that file (#1138, 2026-12-30), so the guard the mint already had was one a
 * permission could step around.
 */
export const keyFileIsPresent = (candidate: string, probe: (candidate: string) => KeyFileProbe = probeKeyFile): boolean =>
  probe(candidate) !== 'absent';

/** The default `%ProgramData%`, used when the environment does not say. */
export const WINDOWS_PROGRAM_DATA = 'C:\\ProgramData';

/** The data root the installer creates under `%ProgramData%`, and the key's place inside it. */
export const INSTALLATION_DATA_DIRECTORY = 'Kelancare';
export const IDENTITY_KEY_DIRECTORY = 'keys';
export const IDENTITY_KEY_FILE_NAME = 'identity.key';

/** What a person or a service stated, if either did. A stated path is the answer and is not checked against the disk. */
export const statedIdentityKey = (lookup: Pick<IdentityKeyLookup, 'flag' | 'env'>): string | undefined => {
  const stated = [lookup.flag, lookup.env].map((value) => (value ?? '').trim()).filter((value) => value !== '');
  return stated.length > 0 ? stated[0] : undefined;
};

/**
 * Where the key is on disk, most current first. Windows-shaped on a Windows platform even when this process is not running there, so the order a clinic
 * gets is the order the tests read.
 */
export const identityKeyCandidates = (lookup: Omit<IdentityKeyLookup, 'flag' | 'env' | 'probe'>): string[] => {
  const join = lookup.platform === 'win32' ? path.win32.join : path.posix.join;
  const candidates: string[] = [];
  if (lookup.platform === 'win32') {
    const programData = (lookup.programData ?? '').trim() || WINDOWS_PROGRAM_DATA;
    candidates.push(join(programData, INSTALLATION_DATA_DIRECTORY, IDENTITY_KEY_DIRECTORY, IDENTITY_KEY_FILE_NAME));
  }
  candidates.push(join(lookup.cliDir, '..', '..', IDENTITY_KEY_DIRECTORY, IDENTITY_KEY_FILE_NAME));
  return candidates;
};

/**
 * The key file this machine should be read from, or undefined when there is none to read.
 *
 * Undefined is a fact rather than a fallback: it means nobody stated a path and neither layout has a key, which is the state the activation refuses
 * with "this machine was not given the key that would prove the data is its own". A custom data root - an installation whose `-DataRoot` was not the
 * default - is what `--identity-key` and `IDENTITY_KEY_FILE` are for, and is why the search does not guess at one.
 */
export const resolveIdentityKeyFile = (lookup: IdentityKeyLookup): string | undefined => {
  const stated = statedIdentityKey(lookup);
  if (stated !== undefined) return stated;
  // A candidate that is there and unreadable is returned rather than skipped: the next candidate is a different file, and falling through would
  // answer "no key on this machine" about a machine whose key is exactly where it should be. The activation then says it cannot be read, and names
  // the account, which is the sentence that leads to a grant.
  return identityKeyCandidates(lookup).find((candidate) => lookup.probe(candidate) !== 'absent');
};
