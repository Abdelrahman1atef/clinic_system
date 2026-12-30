import type { PrismaClient } from '@prisma/client';
import { generateKeyPairSync } from 'crypto';
import { writeFileSync } from 'fs';
import * as identity from './installation-identity.repository';
import { ALGORITHM, generateIdentifier, mintRefusal, refusalMessage, type InstallationIdentity } from './installation-identity.rules';
import { hardenKeyFile } from './installation-identity.acl';

/**
 * T031-02 (079 WP-04, G12): minting the installation's identity, once.
 *
 * It lives in `shared/` beside its rules and repository rather than in a module: T031-02 has no HTTP surface, and a module directory
 * would have to grow five empty layers to satisfy the layering check (`tests/architecture/layering.test.ts`). The registration route
 * arrives with T031-03, and that is when a module exists to hold it.
 *
 * The key pair is generated on the host and the private half is written to a file the operator names; only the public half reaches the
 * database. That asymmetry is the whole point: a dump restored on another machine carries the identity and cannot prove itself, because the
 * key did not travel with it (spec §3.1, §5).
 */
export interface MintResult {
  identity: InstallationIdentity;
  keyFile: string;
}

export class InstallationIdentityExists extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InstallationIdentityExists';
  }
}

/**
 * Generates the pair, writes the private key, then writes the row - in that order, so a failed insert leaves a key file the next attempt
 * refuses rather than an identity whose key nobody holds. The refusal names which half exists, because the two mean different things: a row
 * without a key is a restore that lost its key, and a key without a row is a database that was replaced.
 */
export const mint = async (input: { keyFile: string; mintedBy: string | null; client?: PrismaClient }): Promise<MintResult> => {
  const existing = { identity: await identity.exists(input.client), keyFile: identity.keyFileExists(input.keyFile) };
  const refusal = mintRefusal(existing);
  if (refusal) throw new InstallationIdentityExists(refusalMessage(refusal));

  const { privateKey, publicKey } = generateKeyPairSync(ALGORITHM);
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  writeFileSync(input.keyFile, privatePem, { mode: 0o600 });
  // #805: the mode above is a POSIX statement, and NTFS ignores it. On Windows the file's protection is its ACL, so the mint applies one and
  // reads it back before the identity exists - a key whose ACL did not land is a key that must not become the installation's identity.
  hardenKeyFile(input.keyFile);

  const identifier = generateIdentifier();
  await identity.write({ identifier, publicKey: publicPem, mintedBy: input.mintedBy }, input.client);
  const written = await identity.read(input.client);
  if (!written) throw new Error('the identity row was written and could not be read back');
  return { identity: written, keyFile: input.keyFile };
};

export const current = (): Promise<InstallationIdentity | null> => identity.read();
