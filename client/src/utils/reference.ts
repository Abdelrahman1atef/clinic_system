/**
 * 026 (R13, FR-018): formats an 8-character request reference for display — `'7F3KQ92M'` → `'7F3K-Q92M'`.
 * Anything that is not exactly 8 characters is returned unchanged (never guess at a shape the server did not send).
 */
export const formatReference = (reference: string): string =>
  reference.length === 8 ? `${reference.slice(0, 4)}-${reference.slice(4)}` : reference;

/** Crockford base32 — no I/L/O/U, never ambiguous read aloud or typed back (same alphabet as the server's). */
const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * 026 (D7, FR-020): an 8-character reference for a crash the server never saw — a render error the ErrorBoundary
 * catches before any request was made. Same shape as the server's own (`shared/request-context.ts` `newReference`)
 * so support reads either one the same way; sent back to the server as `reference` on the crash report.
 */
export const newReference = (): string => {
  const bytes = new Uint8Array(5);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let bits = 0n;
  for (const byte of bytes) bits = (bits << 8n) | BigInt(byte);
  let out = '';
  for (let i = 0; i < 8; i++) {
    const shift = BigInt((7 - i) * 5);
    const index = Number((bits >> shift) & 0x1fn);
    out += CROCKFORD_ALPHABET[index];
  }
  return out;
};
