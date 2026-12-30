import { config as loadEnv } from 'dotenv';
loadEnv();

import { PrismaClient } from '@prisma/client';

import { installationId } from '../config/env';
import { mint } from '../shared/installation-identity/installation-identity.mint';
import * as identity from '../shared/installation-identity/installation-identity.repository';
import { identityState } from '../shared/installation-identity/installation-identity.rules';

/**
 * T031-02 (079 WP-04, G12): this installation's identity - mint it once, or say which of the four states it is already in.
 *
 * The key file is a required argument rather than an environment default: the private key's location is a decision the installer makes (it has to be a
 * path the application role can read and no other role can), and a default would silently put it somewhere the installer did not choose.
 *
 * The connection is this program's own decision, taken from the environment it already loads. `installation_identities` is not the application role's to
 * write, so the bypass role is used when the environment offers one - and the caller does not have to rename or swap a connection string to say so. That
 * swap is what an installer block used to do, and a script that names connection keys by hand is how one of them gets missed (#302).
 *
 * Exit codes, and they are a contract rather than a convenience, because the installer's sentences come from them:
 *
 *   0  minted now
 *   3  this installation already has an identity, and its key is at the path given
 *   4  a key exists at the path given and this database has no identity row
 *   5  this database records an identity and the key is not at the path given
 *   2  the usage was wrong
 *   1  the mint failed
 */
const main = async (): Promise<void> => {
  const keyFile = process.argv[2];
  if (!keyFile) {
    console.error('usage: installation-mint <path-to-private-key-file>');
    process.exitCode = 2;
    return;
  }
  const url = process.env.DATABASE_BYPASS_URL ?? process.env.DATABASE_URL;
  // `datasourceUrl`, as `db-roles.ts` and `db-snapshot.ts` do it: naming the datasource instead would break quietly the day the block is renamed.
  const client = url === undefined ? new PrismaClient() : new PrismaClient({ datasourceUrl: url });
  try {
    const existing = { identity: await identity.exists(client), keyFile: identity.keyFileExists(keyFile) };
    const state = identityState(existing);
    if (state === 'complete') {
      const row = await identity.read(client);
      console.log(`identity present: ${row === null ? 'unknown' : row.identifier}; the key is at ${keyFile}`);
      process.exitCode = 3;
      return;
    }
    if (state === 'key-without-row') {
      console.error(`a key exists at ${keyFile} and this database has no identity row: the database was replaced, or a mint wrote the key and failed before its row committed`);
      process.exitCode = 4;
      return;
    }
    if (state === 'row-without-key') {
      const row = await identity.read(client);
      console.error(`this database records an identity (${row === null ? 'unknown' : row.identifier}) and its key is not at ${keyFile}: a restore that lost its key leaves exactly this state`);
      process.exitCode = 5;
      return;
    }
    const result = await mint({ keyFile, mintedBy: process.env.INSTALLATION_MINTED_BY ?? null, client });
    console.log(`installation identity ${result.identity.identifier} minted; public key stored, private key at ${result.keyFile}`);
    console.log(`queue namespace (INSTALLATION_ID): ${installationId}`);
    process.exitCode = 0;
  } catch (err) {
    console.error(`installation-mint: ${(err as Error).message}`);
    process.exitCode = 1;
  } finally {
    await client.$disconnect();
  }
};

void main();
