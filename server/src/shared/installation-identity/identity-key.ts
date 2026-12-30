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
  /** Whether a candidate is on disk. Injected so the decision is a pure function. */
  exists: (candidate: string) => boolean;
  /** `%ProgramData%` on Windows. Injected so a POSIX run can be asked about a Windows-shaped machine. */
  programData?: string | undefined;
}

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
export const identityKeyCandidates = (lookup: Omit<IdentityKeyLookup, 'flag' | 'env' | 'exists'>): string[] => {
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
  return identityKeyCandidates(lookup).find((candidate) => lookup.exists(candidate));
};
