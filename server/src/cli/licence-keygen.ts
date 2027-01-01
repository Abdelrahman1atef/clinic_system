import { generateKeyPairSync } from 'crypto';
import { existsSync, writeFileSync } from 'fs';

/**
 * Generates the vendor's licence key pair, once, on our machine.
 *
 * The private key is written to a file the operator names and never leaves it: it is not printed, not copied into the repository, and not in any
 * clinic's build. The public half is printed as the constant to paste into `server/src/shared/licence/licence.vendor-key.ts` - the one line that
 * makes every installation able to recognise a licence we signed.
 *
 * The refusal when the file exists is deliberate: overwriting a vendor key would invalidate every licence ever issued against it, and a clinic
 * would find out at the next renewal, months later, with no way to tell why.
 *
 *   licence-keygen <path-to-private-key-file>
 *
 * Exit codes: 0 written, 2 usage, 3 the file already exists, 1 failed.
 */
const main = (): void => {
  const keyFile = process.argv[2];
  if (!keyFile) {
    console.error('usage: licence-keygen <path-to-private-key-file>');
    process.exitCode = 2;
    return;
  }
  if (existsSync(keyFile)) {
    console.error(`a file already exists at ${keyFile}: overwriting a vendor key would invalidate every licence issued against it. Move it aside deliberately if that is what you mean.`);
    process.exitCode = 3;
    return;
  }
  try {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    // 0600 on the private half. On Windows this is the POSIX statement; the file's protection there is the folder's ACL, and the operator is told so.
    writeFileSync(keyFile, privatePem, { mode: 0o600 });
    console.log(`vendor private key written to ${keyFile} - keep it off this repository and off every clinic machine`);
    console.log('paste this into server/src/shared/licence/licence.vendor-key.ts as VENDOR_LICENCE_PUBLIC_KEY:');
    console.log('');
    console.log(publicPem.trim());
  } catch (err) {
    console.error(`licence-keygen: ${(err as Error).message}`);
    process.exitCode = 1;
  }
};

void main();
