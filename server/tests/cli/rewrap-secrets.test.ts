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
  orgId = (await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Keys' } })).id;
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

  it('also moves clinic staff authenticator secrets and saved card tokens (audit A11a-5)', async () => {
    keyFile(['k1', 'k2']);
    useKeys('k1');
    const branch = await prisma.branch.create({ data: { organization_id: orgId, name: 'Main', code: 'MAIN', is_main: true } });
    const user = await prisma.user.create({ data: { organization_id: orgId, branch_id: branch.id, email: 'factor@keys.test', password_hash: 'x', first_name: 'F', last_name: 'A' } });
    const factorAad = `user:${user.id}:totp`;
    const cardAad = `organization:${orgId}:payment-token`;
    await prisma.identity.update({ where: { id: user.identity_id }, data: { totp_secret: seal('totp-seed', factorAad) as never } });
    await prisma.savedPaymentMethod.create({
      data: { organization_id: orgId, provider: 'sandbox', token_sealed: JSON.stringify(seal('tok_sbx.card', cardAad)), brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2030 },
    });
    expect(await storedKeyIds()).toEqual({ k1: 2 });

    useKeys('k2');
    expect(await runRewrap()).toEqual({ rewrapped: 2, unchanged: 0 });
    expect(await storedKeyIds()).toEqual({ k2: 2 });
    const factor = (await prisma.identity.findUniqueOrThrow({ where: { id: user.identity_id } })).totp_secret as unknown as SecretBox;
    expect(open(factor, factorAad)).toBe('totp-seed');
    const card = JSON.parse((await prisma.savedPaymentMethod.findFirstOrThrow()).token_sealed) as SecretBox;
    expect(open(card, cardAad)).toBe('tok_sbx.card');
  });

  it('also moves a clinic e-invoicing unit: the signing key and both ZATCA secrets (063 review finding)', async () => {
    keyFile(['k1', 'k2']);
    useKeys('k1');
    const unitAad = (purpose: string, id: string) => `einvoice:${orgId}:${id}:${purpose}`;
    const unit = await prisma.eInvoiceUnit.create({
      data: { organization_id: orgId, environment: 'production', common_name: 'TST', serial: '1-a|2-b|3-c', csr_pem: 'csr', last_hash: 'h', private_key_box: { v: 1 } },
    });
    await prisma.eInvoiceUnit.update({
      where: { id: unit.id },
      data: {
        private_key_box: seal('PRIVATE-KEY', unitAad('key', unit.id)) as never,
        compliance_secret_box: seal('COMPLIANCE', unitAad('compliance', unit.id)) as never,
        production_secret_box: seal('PRODUCTION', unitAad('production', unit.id)) as never,
      },
    });
    expect(await storedKeyIds()).toEqual({ k1: 3 });

    useKeys('k2');
    expect(await runRewrap()).toEqual({ rewrapped: 3, unchanged: 0 });
    expect(await storedKeyIds()).toEqual({ k2: 3 });
    const row = await prisma.eInvoiceUnit.findUniqueOrThrow({ where: { id: unit.id } });
    expect(open(row.private_key_box as unknown as SecretBox, unitAad('key', unit.id))).toBe('PRIVATE-KEY');
    expect(open(row.compliance_secret_box as unknown as SecretBox, unitAad('compliance', unit.id))).toBe('COMPLIANCE');
    expect(open(row.production_secret_box as unknown as SecretBox, unitAad('production', unit.id))).toBe('PRODUCTION');
    // the start-up check now sees these boxes: dropping k2 from the file would stop the boot
    keyFile(['k1']);
    useKeys('k1');
    await expect(assertStoredKeysResolvable()).rejects.toThrow();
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
