import { createPublicKey, randomBytes, sign, verify } from 'crypto';

/**
 * T031-02 (079 WP-04, G12): the rules an installation identity lives by, as pure functions.
 *
 * Separated from the repository the way `installation-state.rules.ts` is, and for the same reason: the cases that matter are the refusals
 * (a second mint, a statement signed by another installation), and a refusal should be provable without a database, a key file or a CLI.
 *
 * What this identity is not: a queue namespace. `installationId` (`config/env.ts`) names Redis keys and is an operator string; this is the
 * value a licence and a registration are bound to, and it is generated rather than chosen.
 */

/** What a generated identifier looks like: 32 hex characters, so it survives a `.env`, a URL, a log line and a filename unchanged. */
export const IDENTIFIER_PATTERN = /^[0-9a-f]{32}$/;

/** 16 bytes of randomness rendered as hex. 128 bits, because a collision here is two installations claiming one licence. */
export const generateIdentifier = (): string => randomBytes(16).toString('hex');

export const ALGORITHM = 'ed25519' as const;

export type MintRefusal = 'identity-exists' | 'key-file-exists';

/**
 * Whether a mint may proceed. Both halves are refusals, not overwrites: a replaced identity is an installation that has lost the licences it
 * was granted, and a replaced key file is one whose stored public key no longer matches the key on disk - an installation that can no longer
 * prove itself while still claiming the identifier it was registered under.
 */
/**
 * Which of the four states the two halves are in.
 *
 * `mintRefusal` answers one question - may this mint proceed - and it collapses the two "already exists" cases into one. The installer has to tell them
 * apart: a row with its key is an installation that is finished, a row without its key is a database that came back from a restore that lost it, and a key
 * without a row is a database that was replaced under a key minted for another. They are three different sentences and two different outcomes, so the
 * state is named here rather than inferred from a refusal message.
 */
export type IdentityState = 'absent' | 'complete' | 'row-without-key' | 'key-without-row';

export const identityState = (existing: { identity: boolean; keyFile: boolean }): IdentityState => {
  if (existing.identity && existing.keyFile) return 'complete';
  if (existing.identity) return 'row-without-key';
  if (existing.keyFile) return 'key-without-row';
  return 'absent';
};

export const mintRefusal = (existing: { identity: boolean; keyFile: boolean }): MintRefusal | null => {
  if (existing.identity) return 'identity-exists';
  if (existing.keyFile) return 'key-file-exists';
  return null;
};

export const refusalMessage = (refusal: MintRefusal): string =>
  refusal === 'identity-exists'
    ? 'this installation already has an identity - minting again would orphan every licence granted to it (see the identity row in installation_identities)'
    : 'the key file already exists - it belongs to an identity this database does not know, so restoring the database is the step, not replacing the key';

/**
 * T031-04 (079 WP-04, G12): what a recovery point's identity means on the machine that is being restored.
 *
 * Four answers, and only one of them is silence:
 *
 *  - `match` - the archive was written by this installation, so the licences and the registration it carries belong here;
 *  - `different` - the archive names another installation. That is not a refusal by itself: moving a clinic onto new hardware is a restore, and the
 *    transfer it implies is T132's decision, not this check's. It is a fact the operator has to see before activating;
 *  - `no-key` - a key file was offered and it is not there. The installation can serve reads and cannot prove anything, which is exactly the state a dump
 *    restored without its key produces (spec §3.1, §5);
 *  - `not-checked` - no key file was offered at all, which the usage line allows for a run that only compares counts. This is NOT `no-key`: the machine
 *    may hold its key perfectly well, and the caller's omission is not evidence about the machine. Conflating the two made every restore of a minted
 *    installation end in a failed restore at its last step with the copy intact;
 *  - `no-identity` - either side has none: an archive from an installation that never minted, or a machine that has not. Nothing to compare.
 */
export type RecoveryIdentityVerdict = 'match' | 'different' | 'no-key' | 'not-checked' | 'no-identity';

/** The three states of the key file, kept apart because they answer different questions. */
export type KeyFileState = 'not-offered' | 'missing' | 'present';

export const recoveryIdentityVerdict = (input: {
  /** What the archive says it was written by, or null when it says nothing. */
  manifestIdentifier: string | null;
  /** What this machine's row says it is, or null when it has none. */
  localIdentifier: string | null;
  /** Whether a key file was offered, and whether it is on this machine. */
  keyFile: KeyFileState;
}): RecoveryIdentityVerdict => {
  if (!input.manifestIdentifier || !input.localIdentifier) return 'no-identity';
  if (input.manifestIdentifier !== input.localIdentifier) return 'different';
  if (input.keyFile === 'not-offered') return 'not-checked';
  return input.keyFile === 'present' ? 'match' : 'no-key';
};

export interface InstallationIdentity {
  identifier: string;
  publicKey: string;
  algorithm: string;
  mintedAt: Date;
  mintedBy: string | null;
}

/** A statement this installation signs: what a registration or a licence refresh carries, verified against the stored public key. */
export const signStatement = (privateKeyPem: string, statement: string): string =>
  sign(null, Buffer.from(statement, 'utf8'), privateKeyPem).toString('base64');

/** True when the statement was signed by the key that pairs with this installation's public key, and by nothing else. */
export const verifyStatement = (publicKeyPem: string, statement: string, signature: string): boolean => {
  try {
    return verify(null, Buffer.from(statement, 'utf8'), createPublicKey(publicKeyPem), Buffer.from(signature, 'base64'));
  } catch {
    // A malformed key or signature is a refusal, not a crash: the caller is a registration that must answer "no".
    return false;
  }
};
