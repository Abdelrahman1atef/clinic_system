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
export const mintRefusal = (existing: { identity: boolean; keyFile: boolean }): MintRefusal | null => {
  if (existing.identity) return 'identity-exists';
  if (existing.keyFile) return 'key-file-exists';
  return null;
};

export const refusalMessage = (refusal: MintRefusal): string =>
  refusal === 'identity-exists'
    ? 'this installation already has an identity - minting again would orphan every licence granted to it (see the identity row in installation_identities)'
    : 'the key file already exists - it belongs to an identity this database does not know, so restoring the database is the step, not replacing the key';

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
