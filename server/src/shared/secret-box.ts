import crypto from 'crypto';
import fs from 'fs';
import { env, isProduction } from '../config/env';
import logger from '../config/logger';

/**
 * 027 (research R8, constitution 1.3.0): envelope encryption for stored secrets (channel credentials, TOTP secrets).
 * Each value gets a random 32-byte data key; the data key is wrapped by a master key (AES-256-GCM both times), and the
 * additional authenticated data (AAD) binds the box to its owner so a copied box does not open elsewhere.
 * Master keys come from `PLATFORM_MASTER_KEY_FILE` (`{ "keys": { "<kid>": "<base64 of 32 bytes>" } }`), never an env value.
 */
export interface SecretBox {
  v: 1;
  /** Master key id used to wrap the data key. */
  kid: string;
  wdk: string;
  wiv: string;
  wtag: string;
  iv: string;
  tag: string;
  ct: string;
}

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;

/** Development fallback so a developer machine works without a key file; refused in production. */
const DEVELOPMENT_KEY_ID = 'dev';
const developmentKey = (): Buffer => crypto.createHash('sha256').update('clinic-system-development-master-key').digest();

let keyCache: Map<string, Buffer> | null = null;
let warned = false;

const loadKeys = (): Map<string, Buffer> => {
  if (keyCache) return keyCache;
  const keys = new Map<string, Buffer>();
  const file = env.PLATFORM_MASTER_KEY_FILE;
  if (file) {
    let parsed: { keys?: Record<string, string> };
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { keys?: Record<string, string> };
    } catch (err) {
      throw new Error(`PLATFORM_MASTER_KEY_FILE is not a JSON file of the form { "keys": { "<id>": "<base64 of 32 bytes>" } } (${(err as Error).name})`);
    }
    for (const [kid, value] of Object.entries(parsed.keys ?? {})) {
      const key = Buffer.from(value, 'base64');
      if (key.length !== KEY_BYTES) throw new Error(`Master key "${kid}" must be ${KEY_BYTES} bytes (base64)`);
      keys.set(kid, key);
    }
    if (keys.size === 0) throw new Error('PLATFORM_MASTER_KEY_FILE contains no keys');
  } else {
    if (isProduction) throw new Error('PLATFORM_MASTER_KEY_FILE is required in production');
    if (!warned) {
      warned = true;
      logger.warn('PLATFORM_MASTER_KEY_FILE is not set — using the development master key (never use this in production)');
    }
    keys.set(DEVELOPMENT_KEY_ID, developmentKey());
  }
  keyCache = keys;
  return keys;
};

/** The key id new boxes are sealed with. */
const currentKeyId = (keys: Map<string, Buffer>): string => {
  if (!env.PLATFORM_MASTER_KEY_FILE) return DEVELOPMENT_KEY_ID;
  if (!keys.has(env.PLATFORM_MASTER_KEY_ID)) {
    throw new Error(`PLATFORM_MASTER_KEY_ID "${env.PLATFORM_MASTER_KEY_ID}" is not in the master key file`);
  }
  return env.PLATFORM_MASTER_KEY_ID;
};

const b64 = (b: Buffer): string => b.toString('base64');

/** Seals `plaintext`; `aad` ties the box to its owner (e.g. `organization:<id>:whatsapp:credentials`). */
export const seal = (plaintext: string, aad: string): SecretBox => {
  const keys = loadKeys();
  const kid = currentKeyId(keys);
  const masterKey = keys.get(kid)!;
  const dataKey = crypto.randomBytes(KEY_BYTES);

  const wiv = crypto.randomBytes(IV_BYTES);
  const wrap = crypto.createCipheriv(ALGORITHM, masterKey, wiv);
  wrap.setAAD(Buffer.from(`wrap:${kid}`));
  const wdk = Buffer.concat([wrap.update(dataKey), wrap.final()]);

  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, dataKey, iv);
  cipher.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);

  return { v: 1, kid, wdk: b64(wdk), wiv: b64(wiv), wtag: b64(wrap.getAuthTag()), iv: b64(iv), tag: b64(cipher.getAuthTag()), ct: b64(ct) };
};

const unwrapDataKey = (box: SecretBox, keys: Map<string, Buffer>): Buffer => {
  const masterKey = keys.get(box.kid);
  if (!masterKey) throw new Error(`Unknown master key id "${box.kid}"`);
  const decipher = crypto.createDecipheriv(ALGORITHM, masterKey, Buffer.from(box.wiv, 'base64'));
  decipher.setAAD(Buffer.from(`wrap:${box.kid}`));
  decipher.setAuthTag(Buffer.from(box.wtag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(box.wdk, 'base64')), decipher.final()]);
};

/** Opens a box; throws when the AAD, the key or the bytes do not match. */
export const open = (box: SecretBox, aad: string): string => {
  const keys = loadKeys();
  const dataKey = unwrapDataKey(box, keys);
  const decipher = crypto.createDecipheriv(ALGORITHM, dataKey, Buffer.from(box.iv, 'base64'));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(box.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(box.ct, 'base64')), decipher.final()]).toString('utf8');
};

/** Re-wraps the data key under the current master key without touching the ciphertext (key rotation). */
export const rewrap = (box: SecretBox): SecretBox => {
  const keys = loadKeys();
  const dataKey = unwrapDataKey(box, keys);
  const kid = currentKeyId(keys);
  const masterKey = keys.get(kid)!;
  const wiv = crypto.randomBytes(IV_BYTES);
  const wrap = crypto.createCipheriv(ALGORITHM, masterKey, wiv);
  wrap.setAAD(Buffer.from(`wrap:${kid}`));
  const wdk = Buffer.concat([wrap.update(dataKey), wrap.final()]);
  return { ...box, kid, wdk: b64(wdk), wiv: b64(wiv), wtag: b64(wrap.getAuthTag()) };
};

/**
 * Start-up check: the key file reads, its current key id is in it (live walk 2026-10-20 — both used to surface only at
 * the first seal, as a 500), and every key id stored in the database is resolvable (production refuses otherwise).
 */
export const assertKeysResolvable = (kids: Iterable<string>): void => {
  const keys = loadKeys();
  currentKeyId(keys);
  const missing = [...new Set(kids)].filter((kid) => !keys.has(kid));
  if (missing.length > 0) throw new Error(`Master key(s) not available: ${missing.join(', ')}`);
};

export const isSecretBox = (value: unknown): value is SecretBox =>
  typeof value === 'object' && value !== null && (value as SecretBox).v === 1 && typeof (value as SecretBox).ct === 'string';

/** 068 (MVP v1.67 P24): authenticate the wrapped key on import; matching key ids alone do not prove matching keys. */
export const canUnwrap = (value: unknown): boolean => {
  if (!isSecretBox(value)) return false;
  try {
    return unwrapDataKey(value, loadKeys()).length === KEY_BYTES;
  } catch {
    return false;
  }
};

/** Test hook: forget cached keys so a test can point the module at another key file. */
export const resetKeyCache = (): void => {
  keyCache = null;
  warned = false;
};
