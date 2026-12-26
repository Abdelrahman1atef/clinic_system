import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { mint, current } from '../../src/shared/installation-identity/installation-identity.mint';
import {
  IDENTIFIER_PATTERN, generateIdentifier, mintRefusal, refusalMessage, signStatement, verifyStatement,
} from '../../src/shared/installation-identity/installation-identity.rules';

/**
 * 079 WP-04 T031-02 (G12, OPS-05): an installation can be named, the name survives, and it refuses to be replaced.
 *
 * The two cases that matter most are the refusals, because the failure they prevent is silent: a second mint orphans every licence granted
 * to the first identity, and a replaced key file leaves a database whose stored public key no longer matches the key on the host - an
 * installation that still claims the identifier it was registered under and can no longer prove it.
 */
const KEYS = mkdtempSync(join(tmpdir(), 'installation-keys-'));

beforeAll(resetDb);
afterAll(async () => {
  rmSync(KEYS, { recursive: true, force: true });
  await disconnectDb();
});

describe('minting the installation identity (T031-02)', () => {
  it('mints exactly one identity: one row, one key file, and a generated identifier', async () => {
    const keyFile = join(KEYS, 'first.pem');
    const result = await mint({ keyFile, mintedBy: 'test-operator' });

    expect(result.identity.identifier).toMatch(IDENTIFIER_PATTERN);
    expect(result.identity.algorithm).toBe('ed25519');
    expect(result.identity.publicKey).toContain('BEGIN PUBLIC KEY');
    expect(readFileSync(keyFile, 'utf8')).toContain('BEGIN PRIVATE KEY');

    const rows = await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM "installation_identities"`;
    expect(Number(rows[0].n)).toBe(1);
    expect((await current())?.identifier).toBe(result.identity.identifier);
  });

  it('refuses a second mint and leaves the first identity untouched', async () => {
    const before = await current();
    const keyFile = join(KEYS, 'second.pem');
    await expect(mint({ keyFile, mintedBy: 'test-operator' })).rejects.toThrow(/already has an identity/);

    const after = await current();
    expect(after?.identifier).toBe(before?.identifier);
    expect(after?.publicKey).toBe(before?.publicKey);
    expect(() => readFileSync(keyFile, 'utf8')).toThrow();
  });

  it('refuses when a key file exists without a row, and says which half is there', async () => {
    // The shape of a database that was replaced under a host that kept its key: the file is there, the identity is not.
    const keyFile = join(KEYS, 'orphan.pem');
    require('fs').writeFileSync(keyFile, 'stray');
    await prisma.$executeRaw`DELETE FROM "installation_identities"`;
    await expect(mint({ keyFile, mintedBy: 'test-operator' })).rejects.toThrow(/key file already exists/);
  });

  it('never puts the private key in the database', async () => {
    const keyFile = join(KEYS, 'never-in-db.pem');
    await prisma.$executeRaw`DELETE FROM "installation_identities"`;
    const minted = await mint({ keyFile, mintedBy: 'test-operator' });
    const privatePem = readFileSync(keyFile, 'utf8');
    const body = privatePem.split('\n').filter((line) => line && !line.startsWith('-----')).join('');

    const rows = await prisma.$queryRaw<Array<Record<string, unknown>>>`SELECT * FROM "installation_identities"`;
    const serialised = JSON.stringify(rows);
    expect(serialised).not.toContain(body.slice(0, 40));
    expect(serialised).not.toContain('PRIVATE KEY');
    expect(minted.identity.publicKey).not.toContain('PRIVATE KEY');
  });

  it('generates identifiers that do not collide, so two installations cannot claim one licence', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i += 1) seen.add(generateIdentifier());
    expect(seen.size).toBe(500);
    expect([...seen].every((id) => IDENTIFIER_PATTERN.test(id))).toBe(true);
  });

  it('answers for itself offline, and for no other installation', async () => {
    const mine = await current();
    const privatePem = readFileSync(join(KEYS, 'never-in-db.pem'), 'utf8');
    const statement = `registration:${mine!.identifier}`;
    const signature = signStatement(privatePem, statement);

    expect(verifyStatement(mine!.publicKey, statement, signature)).toBe(true);
    expect(verifyStatement(mine!.publicKey, `${statement}-tampered`, signature)).toBe(false);

    // A second installation's key does not verify this installation's statement.
    const other = await mint.call(null, { keyFile: join(KEYS, 'other.pem'), mintedBy: null }).catch(() => null);
    expect(other).toBeNull(); // the mint refuses: there is already an identity in this database
    const { generateKeyPairSync } = require('crypto');
    const stranger = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString();
    expect(verifyStatement(stranger, statement, signature)).toBe(false);
  });

  it('a malformed signature is a refusal, not a crash', async () => {
    const mine = await current();
    expect(verifyStatement(mine!.publicKey, 'statement', 'not-base64-at-all')).toBe(false);
    expect(verifyStatement('not a key', 'statement', 'AAAA')).toBe(false);
  });
});

describe('the mint rules, without a database (T031-02)', () => {
  it('names which half already exists, because the two mean different things', () => {
    expect(mintRefusal({ identity: true, keyFile: false })).toBe('identity-exists');
    expect(mintRefusal({ identity: false, keyFile: true })).toBe('key-file-exists');
    expect(mintRefusal({ identity: true, keyFile: true })).toBe('identity-exists');
    expect(mintRefusal({ identity: false, keyFile: false })).toBeNull();
    expect(refusalMessage('identity-exists')).toContain('orphan every licence');
    expect(refusalMessage('key-file-exists')).toContain('restoring the database is the step');
  });
});
