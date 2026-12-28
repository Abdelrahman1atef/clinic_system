import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { waitForPlatformAudit } from '../setup/audit';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, type PlatformSessionInfo } from '../setup/platform';
import { generateIdentifier } from '../../src/shared/installation-identity/installation-identity.rules';

/**
 * 079 WP-04 T031-03 (G12, OPS-05; OD-42 option 2): the platform records which installation hosts which clinic, once, and can say so afterwards.
 *
 * The three refusals are the point: an identifier nobody minted, a clinic that does not exist, and either side already taken. The fourth case is
 * the one that makes a retried request safe - the same pair registered twice updates the row rather than failing.
 */
/**
 * The identity table holds one row per installation, so a case that mints "a fresh installation" replaces that row - including the registration the
 * previous case recorded. Without the reset every later case starts registered to an earlier clinic and answers 409, which is the table being right
 * and the fixture being wrong.
 */
const mintIdentity = async (identifier = generateIdentifier()): Promise<string> => {
  await prisma.$executeRaw`
    INSERT INTO "installation_identities" ("id", "identifier", "public_key", "algorithm")
    VALUES ('installation', ${identifier}, ${'-----BEGIN PUBLIC KEY-----\nprobe\n-----END PUBLIC KEY-----\n'}, 'ed25519')
    ON CONFLICT ("id") DO UPDATE SET "identifier" = ${identifier}, "organization_id" = NULL, "registered_at" = NULL, "registered_by" = NULL
  `;
  return identifier;
};

const clinic = async (name: string): Promise<string> =>
  (await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name, email: `${name.toLowerCase().replace(/\s/g, '')}@test.clinic` } })).id;

let session: PlatformSessionInfo;

beforeAll(async () => {
  await resetDb();
  session = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
});

afterAll(disconnectDb);

describe('the installation registration (T031-03)', () => {
  it('records which installation hosts which clinic, and reads it back', async () => {
    const identifier = await mintIdentity();
    const organizationId = await clinic('Registered Clinic');

    const created = await request(app).post(`${PLATFORM_API}/installations`).set(platformBearer(session.token)).send({ identifier, organization_id: organizationId });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ identifier, organization_id: organizationId });

    const read = await request(app).get(`${PLATFORM_API}/installations/${identifier}`).set(platformBearer(session.token));
    expect(read.status).toBe(200);
    expect(read.body.data.organization_id).toBe(organizationId);
  });

  it('refuses an identifier that was never minted, and names the field', async () => {
    const organizationId = await clinic('No Identity Clinic');
    const refused = await request(app).post(`${PLATFORM_API}/installations`).set(platformBearer(session.token)).send({ identifier: generateIdentifier(), organization_id: organizationId });
    expect(refused.status).toBe(400);
    expect(refused.body.error[0].field).toBe('identifier');
  });

  it('refuses a clinic that does not exist', async () => {
    const identifier = await mintIdentity();
    const refused = await request(app).post(`${PLATFORM_API}/installations`).set(platformBearer(session.token)).send({ identifier, organization_id: '00000000-0000-4000-8000-000000000000' });
    expect(refused.status).toBe(404);
  });

  it('refuses a clinic that was deleted, which still has a row', async () => {
    // A deleted clinic is tombstoned, not removed, so "the row is there" is not "the clinic exists". The middleware that refuses an action on a
    // deleted clinic is mounted on `/tenants/:id/...` and never sees this route, so the clause has to be in the query.
    const identifier = await mintIdentity();
    const gone = await clinic('Deleted Host Clinic');
    await prisma.organization.update({ where: { id: gone }, data: { deleted_at: new Date(), status: 'deleted' } });

    const refused = await request(app).post(`${PLATFORM_API}/installations`).set(platformBearer(session.token)).send({ identifier, organization_id: gone });
    expect(refused.status).toBe(404);
    const row = await prisma.installationIdentity.findFirst({ where: { identifier } });
    expect(row?.organization_id ?? null).toBeNull();
  });

  it('refuses to register one installation to a second clinic', async () => {
    // The other half of "one clinic, one installation" - a second installation claiming the same clinic - cannot be expressed here, and that is a
    // fact about the schema rather than a gap in the test: the identity table holds one row per installation, so a second installation is a different
    // database with its own row. The unique index on `organization_id` is what refuses the case a platform-wide registry would see.
    const identifier = await mintIdentity();
    const firstClinic = await clinic('One Host Clinic');
    expect((await request(app).post(`${PLATFORM_API}/installations`).set(platformBearer(session.token)).send({ identifier, organization_id: firstClinic })).status).toBe(201);

    const secondClinic = await clinic('Second Host Clinic');
    const refused = await request(app).post(`${PLATFORM_API}/installations`).set(platformBearer(session.token)).send({ identifier, organization_id: secondClinic });
    expect(refused.status).toBe(409);
  });

  it('answers a repeated registration by updating the row, so a retry after a timeout is safe', async () => {
    const identifier = await mintIdentity();
    const organizationId = await clinic('Retry Clinic');
    const body = { identifier, organization_id: organizationId };
    expect((await request(app).post(`${PLATFORM_API}/installations`).set(platformBearer(session.token)).send(body)).status).toBe(201);
    const again = await request(app).post(`${PLATFORM_API}/installations`).set(platformBearer(session.token)).send(body);
    expect(again.status).toBe(201);
    const rows = await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM "installation_identities" WHERE "organization_id" = CAST(${organizationId} AS uuid)`;
    expect(Number(rows[0].n)).toBe(1);
  });

  it('unregisters without touching the identity or its key', async () => {
    const identifier = await mintIdentity();
    const organizationId = await clinic('Unregister Clinic');
    await request(app).post(`${PLATFORM_API}/installations`).set(platformBearer(session.token)).send({ identifier, organization_id: organizationId });

    const removed = await request(app).delete(`${PLATFORM_API}/installations/${identifier}`).set(platformBearer(session.token));
    expect(removed.status).toBe(200);

    const rows = await prisma.$queryRaw<Array<{ identifier: string; organization_id: string | null; public_key: string }>>`
      SELECT "identifier", "organization_id", "public_key" FROM "installation_identities" WHERE "identifier" = ${identifier}
    `;
    expect(rows[0].organization_id).toBeNull();
    expect(rows[0].public_key).toContain('BEGIN PUBLIC KEY');
  });

  it('records the registration in the platform audit log', async () => {
    const identifier = await mintIdentity();
    const organizationId = await clinic('Audited Clinic');
    const created = await request(app).post(`${PLATFORM_API}/installations`).set(platformBearer(session.token)).send({ identifier, organization_id: organizationId });
    expect(created.status).toBe(201);
    // #945: the entry is written after the answer, so wait for it before counting. A refused registration writes none, and says so above.
    await waitForPlatformAudit({ action: 'installation.register', target_id: organizationId });
    // The row this case minted, not the newest row of the table: the shared test database has concurrent runs, and another run's registration can
    // commit a later `created_at` between the request and this read (#884, the same root as #848).
    const entries = await prisma.$queryRaw<Array<{ action: string; target_id: string | null }>>`
      SELECT "action", "target_id" FROM "platform_audit_logs" WHERE "action" = 'installation.register' AND "target_id" = ${organizationId}
    `;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ action: 'installation.register', target_id: organizationId });
  });
});
