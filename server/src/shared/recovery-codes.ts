import crypto from 'crypto';

/**
 * 028 (research R5): one-time recovery codes for a second factor, shared by the platform realm (027) and clinic staff
 * (028). Ten codes of 16 characters from a 32-letter alphabet (80 bits) — each stored as a scrypt hash with its own
 * salt, so a database read cannot reveal or replay a code. Codes created earlier with another length keep working:
 * matching never depends on the length.
 */
export interface StoredRecoveryCode {
  hash: string;
  salt: string;
  used_at: string | null;
}

export const RECOVERY_CODE_COUNT = 10;
export const RECOVERY_CODE_LENGTH = 16;

/** Without 0 / O / 1 / I — a code is read aloud or copied by hand. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const newCode = (length: number): string => {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
};

/** Spaces and dashes are display only; case does not matter. */
export const normaliseRecoveryCode = (code: string): string => code.replace(/[\s-]/g, '').toUpperCase();

const scryptHash = (code: string, salt: Buffer): string => crypto.scryptSync(code, salt, 32).toString('hex');

const display = (code: string): string => code.match(/.{1,4}/g)!.join('-');

/** Fresh codes: the plain values (shown once, as `XXXX-XXXX-XXXX-XXXX`) and the set to store. */
export const generate = (count = RECOVERY_CODE_COUNT, length = RECOVERY_CODE_LENGTH): { plain: string[]; stored: StoredRecoveryCode[] } => {
  const plain: string[] = [];
  const stored: StoredRecoveryCode[] = [];
  for (let i = 0; i < count; i += 1) {
    const code = newCode(length);
    const salt = crypto.randomBytes(16);
    plain.push(display(code));
    stored.push({ hash: scryptHash(code, salt), salt: salt.toString('hex'), used_at: null });
  }
  return { plain, stored };
};

/** The stored column value as a list (anything that is not an array — null, `{}` — is an empty set). */
export const asStored = (value: unknown): StoredRecoveryCode[] => (Array.isArray(value) ? (value as StoredRecoveryCode[]) : []);

export const remaining = (stored: unknown): number => asStored(stored).filter((c) => !c.used_at).length;

/** The index of the unused code equal to `input`, or -1. Every entry is compared, so timing never reveals the slot. */
export const indexOf = (stored: unknown, input: string): number => {
  const code = normaliseRecoveryCode(input);
  let found = -1;
  asStored(stored).forEach((entry, index) => {
    const candidate = Buffer.from(scryptHash(code, Buffer.from(entry.salt, 'hex')), 'hex');
    const expected = Buffer.from(entry.hash, 'hex');
    if (!entry.used_at && candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected) && found === -1) found = index;
  });
  return found;
};

/**
 * Spends a code: the set to store afterwards (the matching entry stamped used), or null when no unused code matches.
 * The caller writes it back conditionally on the previous value (compare-and-swap) so a code cannot be spent twice.
 */
export const consume = (stored: unknown, input: string, now: Date = new Date()): StoredRecoveryCode[] | null => {
  const index = indexOf(stored, input);
  if (index === -1) return null;
  return asStored(stored).map((entry, i) => (i === index ? { ...entry, used_at: now.toISOString() } : entry));
};
