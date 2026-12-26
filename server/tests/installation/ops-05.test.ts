import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { generateKeyPairSync } from 'crypto';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, type PlatformSessionInfo } from '../setup/platform';
import { InstallationIdentityExists, current, mint } from '../../src/shared/installation-identity/installation-identity.mint';
import { ALGORITHM, signStatement, verifyStatement } from '../../src/shared/installation-identity/installation-identity.rules';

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
