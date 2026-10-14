// 027 (T097): helpers for the operator console specs — the first platform owner is created through the production CLI
// inside the api container, and TOTP codes are computed here (RFC 6238, SHA-1, 6 digits, 30 s) from the secret the
// first sign-in shows, so a real person's authenticator app is never needed.
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { COMPOSE_ARGS, repoRoot } from '../env';

export const CONSOLE_URL = process.env.E2E_ADMIN_URL ?? 'http://admin.localhost';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const base32Decode = (input: string): Buffer => {
  let bits = '';
  for (const char of input.replace(/=+$/, '').toUpperCase()) bits += BASE32.indexOf(char).toString(2).padStart(5, '0');
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
};

export const totpCode = (secret: string, at: number = Date.now()): string => {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const hmac = crypto.createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const value = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(value % 1_000_000).padStart(6, '0');
};

/** Creates the first platform owner (`platform-bootstrap` refuses a second run, so call it once per stack). */
export const bootstrapPlatformOwner = (email: string, password: string): void => {
  execFileSync(
    'docker',
    ['compose', ...COMPOSE_ARGS, 'exec', '-T', 'api', 'sh', '-c', `printf '%s' "$PW" > /tmp/owner-pw && PLATFORM_OWNER_PASSWORD_FILE=/tmp/owner-pw node dist/cli/platform-bootstrap.js --email ${email} --name "E2E Operator"; rm -f /tmp/owner-pw`],
    { cwd: repoRoot, encoding: 'utf8', env: { ...process.env, PW: password } },
  );
};
