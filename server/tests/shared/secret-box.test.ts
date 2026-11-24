import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { env } from '../../src/config/env';
import * as box from '../../src/shared/secret-box';

/** 027 T009 (research R8): envelope encryption — round trip, AAD binding, tamper, unknown key, rotation. */
const mutable = env as unknown as Record<string, string | undefined>;
let dir: string;
const key = () => crypto.randomBytes(32).toString('base64');

const useKeys = (keys: Record<string, string>, current: string) => {
  const file = path.join(dir, `keys-${crypto.randomUUID()}.json`);
  fs.writeFileSync(file, JSON.stringify({ keys }));
  mutable.PLATFORM_MASTER_KEY_FILE = file;
  mutable.PLATFORM_MASTER_KEY_ID = current;
  box.resetKeyCache();
};

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-box-'));
});
afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  mutable.PLATFORM_MASTER_KEY_FILE = undefined;
  mutable.PLATFORM_MASTER_KEY_ID = 'k1';
  box.resetKeyCache();
});

describe('secret-box', () => {
  beforeEach(() => useKeys({ k1: key() }, 'k1'));

  // Live walk 2026-10-20: a key file that was not JSON, or one without the current key id, passed start-up and only failed
  // at the first seal — the operator's authenticator set-up answered 500 ("Unexpected token…"). The start-up check now
  // reads the file and names the problem.
  it('the start-up check names a key file that is not JSON, or that lacks the current key id', () => {
    const notJson = path.join(dir, 'not-json.key');
    fs.writeFileSync(notJson, crypto.randomBytes(32).toString('base64'));
    mutable.PLATFORM_MASTER_KEY_FILE = notJson;
    box.resetKeyCache();
    expect(() => box.assertKeysResolvable([])).toThrow(/PLATFORM_MASTER_KEY_FILE is not a JSON file/);
    useKeys({ k1: key() }, 'k2');
    expect(() => box.assertKeysResolvable([])).toThrow(/PLATFORM_MASTER_KEY_ID "k2" is not in the master key file/);
  });

  it('round-trips a value', () => {
    const sealed = box.seal('s3cret-token', 'organization:1:whatsapp:credentials');
    expect(sealed.kid).toBe('k1');
    expect(JSON.stringify(sealed)).not.toContain('s3cret-token');
    expect(box.open(sealed, 'organization:1:whatsapp:credentials')).toBe('s3cret-token');
  });

  it('snapshot compatibility authenticates the wrapped key, even if a different key reuses its id', () => {
    const original = key();
    useKeys({ k1: original }, 'k1');
    const sealed = box.seal('fictional', 'snapshot');
    expect(box.canUnwrap(sealed)).toBe(true);
    useKeys({ k1: key() }, 'k1');
    expect(box.canUnwrap(sealed)).toBe(false);
    expect(box.canUnwrap(null)).toBe(false);
    useKeys({ k1: original }, 'k1');
    expect(box.canUnwrap(sealed)).toBe(true);
  });

  it('seals the same text differently each time', () => {
    const a = box.seal('same', 'aad');
    const b = box.seal('same', 'aad');
    expect(a.ct).not.toBe(b.ct);
    expect(a.wdk).not.toBe(b.wdk);
  });

  it('refuses a different AAD', () => {
    const sealed = box.seal('value', 'organization:1:sms:credentials');
    expect(() => box.open(sealed, 'organization:2:sms:credentials')).toThrow();
  });

  it('refuses a tampered box', () => {
    const sealed = box.seal('value', 'aad');
    const flipped = Buffer.from(sealed.ct, 'base64');
    flipped[0] ^= 1;
    expect(() => box.open({ ...sealed, ct: flipped.toString('base64') }, 'aad')).toThrow();
    const tag = Buffer.from(sealed.tag, 'base64');
    tag[0] ^= 1;
    expect(() => box.open({ ...sealed, tag: tag.toString('base64') }, 'aad')).toThrow();
  });

  it('refuses an unknown master key id', () => {
    const sealed = box.seal('value', 'aad');
    expect(() => box.open({ ...sealed, kid: 'gone' }, 'aad')).toThrow(/gone/);
    expect(() => box.assertKeysResolvable(['k1', 'gone'])).toThrow(/gone/);
    expect(() => box.assertKeysResolvable(['k1'])).not.toThrow();
  });

  it('re-wraps under the current key so the old key can be retired', () => {
    const old = key();
    useKeys({ k1: old }, 'k1');
    const sealed = box.seal('rotate me', 'aad');
    useKeys({ k1: old, k2: key() }, 'k2');
    expect(box.open(sealed, 'aad')).toBe('rotate me');
    const rewrapped = box.rewrap(sealed);
    expect(rewrapped.kid).toBe('k2');
    expect(rewrapped.ct).toBe(sealed.ct);
    expect(box.open(rewrapped, 'aad')).toBe('rotate me');
  });

  it('rejects a master key of the wrong length', () => {
    useKeys({ k1: Buffer.alloc(16).toString('base64') }, 'k1');
    expect(() => box.seal('x', 'aad')).toThrow(/32 bytes/);
  });

  it('falls back to a development key when no file is set', () => {
    mutable.PLATFORM_MASTER_KEY_FILE = undefined;
    box.resetKeyCache();
    const sealed = box.seal('dev', 'aad');
    expect(sealed.kid).toBe('dev');
    expect(box.open(sealed, 'aad')).toBe('dev');
  });
});
