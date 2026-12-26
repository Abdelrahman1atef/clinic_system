import { config as loadEnv } from 'dotenv';
loadEnv();

import { installationId } from '../config/env';
import prisma from '../config/db';
import { mint } from '../shared/installation-identity/installation-identity.mint';

/**
 * T031-02 (079 WP-04, G12): mint this installation's identity. Run once, on the host, after the database exists.
 *
 * The key file is a required argument rather than an environment default: the private key's location is a decision the installer makes (it
 * has to be a path the application role can read and no other role can), and a default would silently put it somewhere the installer did not
 * choose. The queue namespace id is printed beside the identity so an operator can see the two values are different things - the identity is
 * what a licence is bound to, the namespace is what Redis keys are named with.
 */
const main = async (): Promise<void> => {
  const keyFile = process.argv[2];
  if (!keyFile) {
    console.error('usage: installation-mint <path-to-private-key-file>');
    process.exitCode = 2;
    return;
  }
  try {
    const result = await mint({ keyFile, mintedBy: process.env.INSTALLATION_MINTED_BY ?? null });
    console.log(`installation identity ${result.identity.identifier} minted; public key stored, private key at ${result.keyFile}`);
    console.log(`queue namespace (INSTALLATION_ID): ${installationId}`);
  } catch (err) {
    console.error(`installation-mint: ${(err as Error).message}`);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
};

void main();
