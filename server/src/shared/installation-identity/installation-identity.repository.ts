import type { PrismaClient } from '@prisma/client';
import prisma from '../../config/db';
import type { InstallationIdentity } from './installation-identity.rules';
import { keyFileIsPresent } from './identity-key';

/**
 * T031-02 (079 WP-04): the installation identity row, read and written with raw SQL.
 *
 * Raw SQL rather than the generated client, exactly as `installation-state.repository.ts` does it: this module then compiles and is reviewed
 * without regenerating the Prisma client, and the one row it touches is not worth a client rebuild in every lane that imports it.
 */
export const read = async (client: PrismaClient = prisma): Promise<InstallationIdentity | null> => {
  const rows = await client.$queryRaw<Array<{ identifier: string; public_key: string; algorithm: string; minted_at: Date; minted_by: string | null }>>`
    SELECT "identifier", "public_key", "algorithm", "minted_at", "minted_by"
      FROM "installation_identities" WHERE "id" = 'installation'
  `;
  const row = rows[0];
  return row ? { identifier: row.identifier, publicKey: row.public_key, algorithm: row.algorithm, mintedAt: row.minted_at, mintedBy: row.minted_by } : null;
};

export const exists = async (client: PrismaClient = prisma): Promise<boolean> => (await read(client)) !== null;

/** Inserts the one row. The unique index on `identifier` and the single-row check are the guards; this does not re-check them. */
export const write = async (input: { identifier: string; publicKey: string; mintedBy: string | null }, client: PrismaClient = prisma): Promise<void> => {
  await client.$executeRaw`
    INSERT INTO "installation_identities" ("id", "identifier", "public_key", "algorithm", "minted_at", "minted_by")
    VALUES ('installation', ${input.identifier}, ${input.publicKey}, 'ed25519', CURRENT_TIMESTAMP, ${input.mintedBy})
  `;
};

/**
 * Whether the host already holds a key file - the other half of "may this mint proceed?".
 *
 * A probe, not a boolean: a key that is there and this account may not stat it counts as present, because the mint's next act would be to overwrite it
 * (`keyFileIsPresent`). The name is kept because the question it answers is still yes/no, and `mintRefusal` reads it as one.
 */
export const keyFileExists = (keyFile: string): boolean => keyFileIsPresent(keyFile);
