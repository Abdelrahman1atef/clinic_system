import crypto from 'crypto';

/**
 * 027 (research R5): RFC 6238 time-based one-time passwords on `node:crypto` — HMAC-SHA1, 6 digits, 30-second steps,
 * ±1 step of clock skew, replay protection through the last accepted step. No dependency: ~40 lines with published
 * test vectors (RFC 6238 Appendix B).
 */
export const STEP_SECONDS = 30;
export const DIGITS = 6;
const SECRET_BYTES = 20;
const WINDOW = 1;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const base32Encode = (buffer: Buffer): string => {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
};

export const base32Decode = (text: string): Buffer => {
  const clean = text.replace(/[\s=-]/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = ALPHABET.indexOf(char);
    if (index === -1) throw new Error('Invalid base32 character');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
};

export const generateSecret = (): string => base32Encode(crypto.randomBytes(SECRET_BYTES));

export const stepOf = (timeMs: number): number => Math.floor(timeMs / 1000 / STEP_SECONDS);

/** The code for one step; `secret` is base32, `algorithm` only differs in the RFC's SHA-256/512 vectors. */
export const codeAt = (secret: string, step: number, algorithm: 'sha1' | 'sha256' | 'sha512' = 'sha1'): string => {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac(algorithm, base32Decode(secret)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(binary % 10 ** DIGITS).padStart(DIGITS, '0');
};

const safeEqual = (a: string, b: string): boolean => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

/**
 * Checks a submitted code against the steps around `nowMs` (±1). Returns the accepted step, or null when the code is
 * wrong or its step is not newer than `lastStep` (a code is accepted once — replay protection).
 */
export const verify = (secret: string, code: string, lastStep: number | bigint | null, nowMs: number = Date.now()): number | null => {
  if (!/^\d{6}$/.test(code)) return null;
  const current = stepOf(nowMs);
  const last = lastStep === null ? -1 : Number(lastStep);
  let accepted: number | null = null;
  for (let step = current - WINDOW; step <= current + WINDOW; step++) {
    // Compare every candidate (no early exit) so timing does not reveal which step matched.
    if (safeEqual(codeAt(secret, step), code) && step > last) accepted = accepted === null || step > accepted ? step : accepted;
  }
  return accepted;
};

export const otpauthUri = (email: string, secret: string, issuer = 'Clinic Platform'): string =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
