import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { generateKeyPairSync } from 'crypto';
import { spawnSync } from 'child_process';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, type PlatformSessionInfo } from '../setup/platform';
import { InstallationIdentityExists, current, mint } from '../../src/shared/installation-identity/installation-identity.mint';
import { ALGORITHM, generateIdentifier, signStatement, verifyStatement } from '../../src/shared/installation-identity/installation-identity.rules';

/**
 * 079 WP-04 T031-05: the OPS-05 installation half as cases, and the G12 identity case.
 *
 * The other installation suites prove each child on its own - the mint once, the registration, the recovery verdict. This one walks the
 * install path as one thing, because that is where a step can be dropped without any single child noticing: a clean install that mints and
 * then registers, an install whose key cannot be written, a restore onto clean hardware, and a statement that verifies on the installation it
 * was minted for and nowhere else.
 *
 * Two things this file exists to make fail: an install path that mints no identity (the registration then has nothing to present, and the first
 * case cannot pass), and a registration that accepts an unproven claim (an identifier nobody minted is refused, which the first case checks
 * before it registers).
 */
const keyFileIn = (dir: string): string => join(dir, 'installation-key.pem');

const clinic = async (name: string): Promise<string> =>
  (await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name, email: `${name.toLowerCase().replace(/\s/g, '')}@test.clinic` } })).id;

let session: PlatformSessionInfo;
let dir: string;

beforeAll(async () => {
  await resetDb();
  session = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ops-05-'));
});

afterEach(async () => {
  rmSync(dir, { recursive: true, force: true });
  // One row per installation, so each case starts from the install it describes rather than from the last one's.
  await prisma.installationIdentity.deleteMany();
});

afterAll(disconnectDb);

describe('OPS-05: a clean install mints its identity and registers (T031-05)', () => {
  it('mints on install, registers the clinic it hosts, and reads the registration back', async () => {
    const minted = await mint({ keyFile: keyFileIn(dir), mintedBy: 'installer' });
    expect(minted.identity.identifier).toMatch(/^[0-9a-f]{32}$/);
    // Minted is not registered: the row exists and carries no clinic until the registration records one.
    expect(await prisma.installationIdentity.findFirstOrThrow()).toMatchObject({ organization_id: null, registered_at: null });

    const organizationId = await clinic('Clean Install Clinic');
    // An identifier nobody minted is refused first, so the case would not pass by registering something that was never an installation.
    const unproven = await request(app)
      .post(`${PLATFORM_API}/installations`)
      .set(platformBearer(session.token))
      .send({ identifier: 'f'.repeat(32), organization_id: organizationId });
    expect(unproven.status).toBe(400);

    const registered = await request(app)
      .post(`${PLATFORM_API}/installations`)
      .set(platformBearer(session.token))
      .send({ identifier: minted.identity.identifier, organization_id: organizationId });
    expect(registered.status).toBe(201);

    const read = await request(app).get(`${PLATFORM_API}/installations/${minted.identity.identifier}`).set(platformBearer(session.token));
    expect(read.body.data).toMatchObject({ identifier: minted.identity.identifier, organization_id: organizationId });
    // The install is one row that is now registered, not a second row that remembers a registration.
    expect(await prisma.installationIdentity.count()).toBe(1);
    expect((await prisma.installationIdentity.findFirstOrThrow()).registered_at).not.toBeNull();
  });

  it('refuses the install when the mint cannot write its key, and leaves no identity behind', async () => {
    const unwritable = join(dir, 'no-such-directory', 'installation-key.pem');
    await expect(mint({ keyFile: unwritable, mintedBy: 'installer' })).rejects.toThrow();
    // A key that could not be written must not leave a row: an identity whose key nobody holds is a machine that cannot prove itself.
    expect(await prisma.installationIdentity.count()).toBe(0);
    expect(await current()).toBeNull();
    // And the refusal is about the key, not about the installation: the same install succeeds once it can write.
    const minted = await mint({ keyFile: keyFileIn(dir), mintedBy: 'installer' });
    expect(minted.identity.identifier).toMatch(/^[0-9a-f]{32}$/);
  });

  it('presents the restored identity rather than minting a new one, on hardware that has just been wiped', async () => {
    const first = await mint({ keyFile: keyFileIn(dir), mintedBy: 'installer' });
    const keyPem = await prisma.installationIdentity.findFirstOrThrow();

    // Clean hardware, a restored dump and the key file beside it: the row is there, so this is the same installation coming back.
    await expect(mint({ keyFile: keyFileIn(dir), mintedBy: 'installer' })).rejects.toBeInstanceOf(InstallationIdentityExists);
    expect((await current())?.identifier).toBe(first.identity.identifier);
    expect(await prisma.installationIdentity.count()).toBe(1);

    // The same restore without its key: still not a fresh install, and the refusal says which half is missing rather than minting over it.
    rmSync(keyFileIn(dir), { force: true });
    await expect(mint({ keyFile: keyFileIn(dir), mintedBy: 'installer' })).rejects.toThrow(/identity/i);
    expect((await current())?.identifier).toBe(first.identity.identifier);
    expect(await prisma.installationIdentity.count()).toBe(1);
    expect(keyPem.identifier).toBe(first.identity.identifier);
  });
});

describe('G12: an entitlement minted for one installation does not verify on another (T031-05)', () => {
  it('verifies a statement on the installation it was minted for, and nowhere else', async () => {
    const minted = await mint({ keyFile: keyFileIn(dir), mintedBy: 'installer' });
    const privatePem = readFileSync(keyFileIn(dir), 'utf8');

    // A second installation's key, generated the way an install generates one, never minted into this database.
    const other = generateKeyPairSync(ALGORITHM);
    const otherPublicPem = other.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    expect(otherPublicPem).not.toBe(minted.identity.publicKey);

    const licence = `licence:${minted.identity.identifier}:core.patients:2027-01-01`;
    const signature = signStatement(privatePem, licence);

    // Offline, with no network client involved: the same statement, the two installations' public halves.
    expect(verifyStatement(minted.identity.publicKey, licence, signature)).toBe(true);
    expect(verifyStatement(otherPublicPem, licence, signature)).toBe(false);
    // And a licence naming the other installation does not become this one's by presenting it here.
    expect(verifyStatement(minted.identity.publicKey, `licence:${'e'.repeat(32)}:core.patients:2027-01-01`, signature)).toBe(false);

    // The private half never reaches the database, which is what makes the dump insufficient to prove itself elsewhere.
    const row = await prisma.installationIdentity.findFirstOrThrow();
    expect(JSON.stringify(row)).not.toContain('BEGIN PRIVATE KEY');
  });
});

/**
 * §1.6: two installations never share an identifier. A single mint cannot show this - the collision it forbids is between two machines - so it is
 * checked over a batch, as the acceptance asks ("rather than by inspection").
 *
 * What a green batch does **not** show: that the identifier is unpredictable. Twenty thousand distinct 32-hex values come from a counter as easily as
 * from randomness - `next++.toString(16).padStart(32, '0')` satisfies both assertions below - and a guessable identifier is the opposite of what §1.6
 * is for. The second case is the one that guards that, by holding the identifier to `crypto.randomBytes(16)`: a counter fails it, and so does a
 * generator whose byte count quietly shrinks from the 128 bits this rests on.
 *
 * What neither case holds: that the mint takes its identifier from this generator and from nothing else. That is read in `installation-identity.mint.ts`,
 * where `generateIdentifier()` is its only source, and it cannot be tested here - the single-row constraint forbids minting a second installation in one
 * database to compare against.
 */
describe('OPS-05 §1.6: identifiers do not collide across a batch (T031-05)', () => {
  it('generates distinct 32-hex identifiers over a batch far larger than any clinic will ever mint', () => {
    const batch = Array.from({ length: 20_000 }, () => generateIdentifier());
    expect(batch.every((identifier) => /^[0-9a-f]{32}$/.test(identifier))).toBe(true);
    expect(new Set(batch).size).toBe(batch.length);
  });

  it('draws each identifier from sixteen random bytes, so a distinct-but-guessable generator fails', () => {
    const crypto = require('crypto') as typeof import('crypto');
    const spy = jest.spyOn(crypto, 'randomBytes');
    try {
      const identifier = generateIdentifier();
      // Sixteen bytes is the 128 bits the whole scheme rests on: a smaller draw is a smaller space, and a counter draws nothing at all.
      expect(spy).toHaveBeenCalledWith(16);
      expect(identifier).toMatch(/^[0-9a-f]{32}$/);
    } finally {
      spy.mockRestore();
    }
  });
});

/**
 * The install path is the command, not the service under it: `installation-mint` is what the installer runs, and every case above would still
 * pass if that file stopped calling the mint. This runs the real entry point, the way the installer does, and reads what it leaves behind.
 */
describe('OPS-05: the install command itself mints, registers and refuses (T031-05)', () => {
  const serverRoot = resolve(__dirname, '../..');
  const runMint = (args: string[]) =>
    spawnSync(process.execPath, [join(serverRoot, 'node_modules/tsx/dist/cli.mjs'), 'src/cli/installation-mint.ts', ...args], {
      cwd: serverRoot, encoding: 'utf8', env: process.env,
    });

  it('mints on the command the installer runs, and the identifier it prints is the one the platform registers', async () => {
    const keyFile = keyFileIn(dir);
    const minted = runMint([keyFile]);
    // dotenv prints its own tip on stderr, so the assertion is about a refusal rather than about silence.
    expect(minted.stderr).not.toContain('installation-mint:');
    expect(minted.status).toBe(0);
    const printed = minted.stdout.match(/([0-9a-f]{32})/);
    expect(printed).not.toBeNull();
    // The command's own product: a key on disk, a row carrying the same identifier it printed, and no private half in the database.
    expect(existsSync(keyFile)).toBe(true);
    expect(readFileSync(keyFile, 'utf8')).toContain('BEGIN PRIVATE KEY');
    const row = await prisma.installationIdentity.findFirstOrThrow();
    expect(row.identifier).toBe(printed![1]);
    expect(JSON.stringify(row)).not.toContain('PRIVATE KEY');
    // And what an install then does with it: the platform registers the clinic against that identifier and can read it back.
    const organizationId = await clinic('Command Install Clinic');
    const registered = await request(app)
      .post(`${PLATFORM_API}/installations`)
      .set(platformBearer(session.token))
      .send({ identifier: printed![1], organization_id: organizationId });
    expect(registered.status).toBe(201);
    expect((await prisma.installationIdentity.findFirstOrThrow()).organization_id).toBe(organizationId);
  });

  it('reports the identity it already has on a second run, and refuses a run whose key cannot be written, without touching the identity it has', async () => {
    const keyFile = keyFileIn(dir);
    expect(runMint([keyFile]).status).toBe(0);
    const first = await prisma.installationIdentity.findFirstOrThrow();

    // 3 is "this installation already has an identity, and its key is at the path given" - the installer's own sentence comes from that code, so the
    // second run reports rather than refuses. A refusal would leave the install unable to tell a finished machine from a broken one.
    const again = runMint([keyFile]);
    expect(again.status).toBe(3);
    expect(again.stdout).toContain('identity present');
    expect(await prisma.installationIdentity.count()).toBe(1);
    expect((await prisma.installationIdentity.findFirstOrThrow()).identifier).toBe(first.identifier);

    // A fresh machine whose key path cannot be written: the command fails and leaves no identity, which is the state an install must not end in.
    await prisma.installationIdentity.deleteMany();
    rmSync(keyFile, { force: true });
    const unwritable = runMint([join(dir, 'no-such-directory', 'installation-key.pem')]);
    expect(unwritable.status).toBe(1);
    expect(await prisma.installationIdentity.count()).toBe(0);
  });

  /**
   * §1.2's second clause, which the case above does not reach: it checks that the identifier survives, not that the key material does. A refusal that
   * regenerated the pair before deciding to refuse would leave the identifier alone and the key file rewritten - an installation whose stored public
   * key no longer matches the key on disk, which is the state that cannot prove itself at all.
   */
  it('leaves the identifier, the public key and the key file byte-identical after a second run', async () => {
    const keyFile = keyFileIn(dir);
    expect(runMint([keyFile]).status).toBe(0);

    const before = await prisma.installationIdentity.findFirstOrThrow();
    const keyBefore = readFileSync(keyFile);

    const second = runMint([keyFile]);
    expect(second.status).toBe(3);
    expect(second.stdout).toContain('identity present');

    const after = await prisma.installationIdentity.findFirstOrThrow();
    expect(after.identifier).toBe(before.identifier);
    expect(after.public_key).toBe(before.public_key);
    expect(after.minted_at.getTime()).toBe(before.minted_at.getTime());
    // The bytes, not the path: a rewritten key file with the same name would pass every assertion above.
    expect(readFileSync(keyFile).equals(keyBefore)).toBe(true);
  });

  /**
   * The guard the two cases above no longer reach. `mint()` runs only when the command's state check says `absent`, so its own refusal is what covers
   * the one case the check cannot: a second row created between the read and the insert. That is the last line of defence for the single-row
   * constraint, and it is asked directly here rather than through the command, because a case that goes through the command proves the command.
   */
  it('refuses a second mint at the function, and leaves the identity and the key untouched', async () => {
    const keyFile = keyFileIn(dir);
    const first = await mint({ keyFile, mintedBy: null });
    const keyBefore = readFileSync(keyFile);

    await expect(mint({ keyFile, mintedBy: null })).rejects.toBeInstanceOf(InstallationIdentityExists);

    const row = await prisma.installationIdentity.findFirstOrThrow();
    expect(row.identifier).toBe(first.identity.identifier);
    expect(await prisma.installationIdentity.count()).toBe(1);
    expect(readFileSync(keyFile).equals(keyBefore)).toBe(true);
  });
});
