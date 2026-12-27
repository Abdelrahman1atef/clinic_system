import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, type PlatformSessionInfo, type TestAdmin } from '../setup/platform';
import { mint } from '../../src/shared/installation-identity/installation-identity.mint';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

/**
 * 079 WP-04 T031-05, OPS-05 §2: the registration half - the platform knows which installation hosts which clinic.
 *
 * §1 is in `ops-05.test.ts` (the install path as one thing, and the missing-key states in `missing-key.test.ts`). This file holds the other half, which
 * had no case at all: one row per installation, the four refusals, the audit entry each act leaves, and the two shape rules - the identifier travels in
 * the body, and nothing key-shaped reaches the audit.
 *
 * Two things this file exists to make fail: a registration that records a second row for the same installation (a retried request must not become a
 * second clinic), and a refusal that is not audited with its actor and action - §2.3 asks for the audit, not just the 400.
 */
const keyFileIn = (dir: string): string => join(dir, 'installation-key.pem');

const clinic = async (name: string): Promise<string> =>
  (await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name, email: `${name.toLowerCase().replace(/\s/g, '')}@test.clinic` } })).id;

const register = (token: string, body: Record<string, unknown>) => request(app).post(`${PLATFORM_API}/installations`).set(platformBearer(token)).send(body);

let admin: TestAdmin;
let session: PlatformSessionInfo;
let dir: string;

beforeAll(async () => {
  await resetDb();
  admin = await createAdmin({ role: 'platform_owner' });
  session = await platformSignIn(app, admin);
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ops-05-reg-'));
});

afterEach(async () => {
  rmSync(dir, { recursive: true, force: true });
  await prisma.installationIdentity.deleteMany();
});

afterAll(disconnectDb);

describe('OPS-05 §2: which installation hosts which clinic (T031-05)', () => {
  it('records a registration, reads it back by its identifier, and has no route that lists them', async () => {
    const minted = await mint({ keyFile: keyFileIn(dir), mintedBy: 'installer' });
    const organizationId = await clinic('Registered Clinic');

    expect((await register(session.token, { identifier: minted.identity.identifier, organization_id: organizationId })).status).toBe(201);

    const read = await request(app).get(`${PLATFORM_API}/installations/${minted.identity.identifier}`).set(platformBearer(session.token));
    expect(read.status).toBe(200);
    expect(read.body.data).toMatchObject({ identifier: minted.identity.identifier, organization_id: organizationId });

    // §2.1: the collection is not a route. If someone adds one, this case fails and the acceptance note has to be corrected with it.
    const list = await request(app).get(`${PLATFORM_API}/installations`).set(platformBearer(session.token));
    expect(list.status).toBe(404);
  });

  it('a second registration of the same pair updates the row instead of adding one', async () => {
    const minted = await mint({ keyFile: keyFileIn(dir), mintedBy: 'installer' });
    const organizationId = await clinic('Retried Clinic');
    const other = await createAdmin({ role: 'platform_owner' });
    const otherSession = await platformSignIn(app, other);

    expect((await register(session.token, { identifier: minted.identity.identifier, organization_id: organizationId })).status).toBe(201);
    const first = await prisma.installationIdentity.findFirstOrThrow();

    // A retry after a timeout, from a different operator: the same pair, so it is the same registration - one row, and the row records who last said it.
    expect((await register(otherSession.token, { identifier: minted.identity.identifier, organization_id: organizationId })).status).toBe(201);

    expect(await prisma.installationIdentity.count()).toBe(1);
    const after = await prisma.installationIdentity.findFirstOrThrow();
    expect(after.identifier).toBe(minted.identity.identifier);
    expect(after.organization_id).toBe(organizationId);
    expect(after.registered_by).toBe(other.id);
    expect(after.registered_at?.getTime()).toBeGreaterThanOrEqual(first.registered_at?.getTime() ?? 0);
  });

  it('refuses an identifier that was never minted, and the refusal is audited with its actor and action', async () => {
    const organizationId = await clinic('Nobody Clinic');
    const unminted = 'f'.repeat(32);

    const refused = await register(session.token, { identifier: unminted, organization_id: organizationId });
    expect(refused.status).toBe(400);
    // Nothing was recorded: a refused registration leaves the installation unregistered rather than half-registered.
    expect(await prisma.installationIdentity.count()).toBe(0);

    await settle();
    const entry = await prisma.platformAuditLog.findFirst({ where: { action: 'installation.register', outcome: 'refused' }, orderBy: { created_at: 'desc' } });
    expect(entry).not.toBeNull();
    expect(entry).toMatchObject({ platform_admin_id: admin.id, role: 'platform_owner', action: 'installation.register', outcome: 'refused' });
    expect(entry?.changes).toMatchObject({ identifier: unminted, organization_id: organizationId });
  });

  it('refuses a registration that would move an installation to another clinic, and leaves the first one as it was', async () => {
    const minted = await mint({ keyFile: keyFileIn(dir), mintedBy: 'installer' });
    const firstClinic = await clinic('First Clinic');
    const secondClinic = await clinic('Second Clinic');

    expect((await register(session.token, { identifier: minted.identity.identifier, organization_id: firstClinic })).status).toBe(201);

    // One installation belongs to one clinic: moving it is a transfer decision (T132), not a second registration.
    const moved = await register(session.token, { identifier: minted.identity.identifier, organization_id: secondClinic });
    expect(moved.status).toBe(409);
    // The refusal names the clinic conflict, not a generic 409: the operator reads why before calling anyone.
    expect(moved.body.message).toMatch(/another clinic/i);

    // The refusal left the registration this case minted exactly as it was, and put nothing on the clinic that asked for it.
    const row = await prisma.installationIdentity.findFirstOrThrow({ where: { identifier: minted.identity.identifier } });
    expect(row.organization_id).toBe(firstClinic);
    expect(await prisma.installationIdentity.count({ where: { organization_id: secondClinic } })).toBe(0);
  });

  /**
   * §2.4's other half - "a registration naming an identifier already registered to another clinic is refused" is above; its sibling, "a clinic that
   * already hosts one", cannot be built and is not a case here. `platform-installation.service.ts` reaches it only when `findByOrganization(clinic)`
   * returns a row whose identifier differs from the request's, and `installation_identities_single_row` (`CHECK id = 'installation'`, migration
   * 20261226010000) permits one row per database: a second identifier is refused as `errors.installation_unknown` (400) before that line, and the same
   * identifier does not differ. The branch is unreachable, so `errors.organization_already_registered` is never returned by this route - recorded here
   * rather than written as a case that would pass by asserting the refusal of a different line.
   */

  it('takes the identifier in the body, and the audit entry keeps no key material', async () => {
    const minted = await mint({ keyFile: keyFileIn(dir), mintedBy: 'installer' });
    const organizationId = await clinic('Body Clinic');

    // The same value in the query and not in the body is not a registration: the route reads the body (§2.5, SEC-06).
    const inQuery = await request(app)
      .post(`${PLATFORM_API}/installations?identifier=${minted.identity.identifier}`)
      .set(platformBearer(session.token))
      .send({ organization_id: organizationId });
    expect(inQuery.status).toBe(400);
    expect(await prisma.installationIdentity.findFirstOrThrow().then((r) => r.organization_id)).toBeNull();

    expect((await register(session.token, { identifier: minted.identity.identifier, organization_id: organizationId })).status).toBe(201);

    await settle();
    const entry = await prisma.platformAuditLog.findFirst({ where: { action: 'installation.register', outcome: 'success' }, orderBy: { created_at: 'desc' } });
    // The allow-list keeps exactly the two facts the act is: which installation, which clinic. A key would be a third, and it is never sent.
    expect(Object.keys((entry?.changes ?? {}) as Record<string, unknown>).sort()).toEqual(['identifier', 'organization_id']);
    expect(JSON.stringify(entry?.changes)).not.toMatch(/PRIVATE|BEGIN .*KEY|public_key/i);
  });
});
