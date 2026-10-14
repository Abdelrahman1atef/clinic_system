import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { env } from '../../src/config/env';
import { open, resetKeyCache, seal, type SecretBox } from '../../src/shared/secret-box';
import { assertStoredKeysResolvable, runRewrap, storedKeyIds } from '../../src/cli/rewrap-secrets';

/** 027 T096 (FR-043): rotating the master key re-wraps data keys only; a stored key the file lacks stops production boot. */
const mutable = env as unknown as Record<string, string | undefined>;
const saved = { file: env.PLATFORM_MASTER_KEY_FILE, id: env.PLATFORM_MASTER_KEY_ID };
let dir: string;
let file: string;
let orgId: string;

const keyFile = (kids: string[]) => {
  fs.writeFileSync(file, JSON.stringify({ keys: Object.fromEntries(kids.map((k) => [k, crypto.randomBytes(32).toString('base64')])) }));
};
const useKeys = (id: string) => {
  mutable.PLATFORM_MASTER_KEY_FILE = file;
  mutable.PLATFORM_MASTER_KEY_ID = id;
  resetKeyCache();
};
const aad = () => `organization:${orgId}:whatsapp:credentials`;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keys-'));
  file = path.join(dir, 'keys.json');
});
beforeEach(async () => {
  await resetDb();
  orgId = (await prisma.organization.create({ data: { name: 'Keys' } })).id;
});
afterAll(async () => {
  mutable.PLATFORM_MASTER_KEY_FILE = saved.file;
  mutable.PLATFORM_MASTER_KEY_ID = saved.id;
  resetKeyCache();
  fs.rmSync(dir, { recursive: true, force: true });
  await disconnectDb();
});

const store = (box: SecretBox) =>
  prisma.tenantChannelSetting.create({ data: { organization_id: orgId, channel: 'whatsapp', provider: 'meta', credentials: box as never } });

describe('rewrap-secrets', () => {
  it('moves boxes to the current key, keeps the ciphertext and the plaintext, and is idempotent', async () => {
    keyFile(['k1', 'k2']);
    useKeys('k1');
    const box = seal('super-secret', aad());
    await store(box);
    expect(await storedKeyIds()).toEqual({ k1: 1 });

    useKeys('k2');
    expect(await runRewrap()).toEqual({ rewrapped: 1, unchanged: 0 });
    expect(await storedKeyIds()).toEqual({ k2: 1 });
    const row = await prisma.tenantChannelSetting.findFirstOrThrow();
    const next = row.credentials as unknown as SecretBox;
    expect(next.ct).toBe(box.ct);
    expect(open(next, aad())).toBe('super-secret');
    expect(await runRewrap()).toEqual({ rewrapped: 0, unchanged: 1 });
  });

  it('refuses to start when a stored key id is missing from the key file, and passes when all are present', async () => {
    keyFile(['k1', 'k2']);
    useKeys('k1');
    await store(seal('x', aad()));
    await expect(assertStoredKeysResolvable()).resolves.toBeUndefined();
    keyFile(['k2']);
    useKeys('k2');
    await expect(assertStoredKeysResolvable()).rejects.toThrow(/k1/);
  });
});
