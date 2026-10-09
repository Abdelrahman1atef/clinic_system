import { AsyncLocalStorage } from 'async_hooks';
import crypto from 'crypto';

/**
 * 026 (R13, FR-018): every request (and every background job) runs inside an `AsyncLocalStorage` context carrying
 * a short reference the caller can read back to support, plus the organisation/user once known. `config/logger.ts`
 * and `utils/response.ts` read it so every log line and every error envelope carries the same reference.
 */
export interface RequestContext {
  requestId: string;
  organizationId?: string;
  userId?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** Crockford base32 (no I/L/O/U — never ambiguous when read aloud or typed back). */
const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 8 characters from 5 random bytes (40 bits / 5 bits per character — an exact fit, no padding). */
export const newReference = (): string => {
  const bytes = crypto.randomBytes(5);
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

/** Runs `fn` inside a fresh context (the request-context middleware; BullMQ job processors). */
export const runWithContext = <T>(context: RequestContext, fn: () => T): T => storage.run(context, fn);

/** The current context, or `undefined` outside any (a script, a test that never set one up). */
export const currentContext = (): RequestContext | undefined => storage.getStore();

/** Fills in the organisation/user once `authenticate` resolves them (never overwrites with `undefined`). */
export const setContextActor = (organizationId?: string, userId?: string): void => {
  const ctx = storage.getStore();
  if (!ctx) return;
  if (organizationId) ctx.organizationId = organizationId;
  if (userId) ctx.userId = userId;
};
