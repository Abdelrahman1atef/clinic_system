import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles, loginAs, provisionRoles, seedOrgBranchAdmin } from '../setup/auth';
import { fixClock, localInstant, newPatient, realClock } from './fixtures';

/**
 * 079 WP-13 T082-02 (COMM-10): one clinic cannot reach, or infer, another clinic's figures.
 *
 * The consolidation across a group's clinics is deferred by the owner's answer on OD-30 ("no cross-clinic reporting for now"), so
 * what has to stay true while it is deferred is the other half: every report answer is built from the caller's own organisation,
 * and there is no route, parameter or arithmetic by which a second clinic's numbers arrive in it.
 *
 * Three cases, and each fails for a different reason if the boundary moves:
 *
 *  1. **The reports read.** A's answer counts A's registrations, not the sum of A's and B's, with both clinics holding rows.
 *  2. **The inference.** Rows added to B leave A's answer unchanged while B's own answer moves. Without this, a case could pass by
 *     reading a global count and happening to hold the only rows in the database - which is the failure mode a single-clinic suite
 *     cannot see.
 *  3. **The entitlement read.** A's token asking for B's branch is refused as absent rather than answered, because the branch is
 *     looked up inside the caller's organisation (`report.service.ts`, `branchOf`) - so the scope comes from the token, never from
 *     the query.
 *
 * Every request carries `fresh=true`, so each answer is recomputed from the database instead of read from the ten-minute report
 * cache. Without it the second case could pass on a cached answer that was never recomputed at all.
 */
interface Overview {
  figures: Record<string, { value: unknown; source: string; kind?: string }>;
}

interface Clinic {
  organizationId: string;
  branchId: string;
  token: string;
}

const PERIOD = 'from=2026-02-01&to=2026-02-10&fresh=true';
const REGISTERED = localInstant('2026-02-05', '09:00');

const overview = (token: string, query = '') =>
  request(app).get(`/api/v1/reports/overview?${PERIOD}${query}`).set(bearer(token));

const registrations = (body: { data: Overview }): unknown => body.data.figures.registrations?.value;

/** A clinic of its own: the shared fixture's owner email is fixed, so a second clinic builds its own organisation and owner. */
const secondClinic = async (name: string): Promise<Clinic> => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN', is_main: true } });
  const roles = await provisionRoles(organization.id);
  const owner = await createUserWithRoles(app, { organizationId: organization.id, branchId: branch.id, roleId: roles.owner, userId: branch.id, roles }, ['owner']);
  return { organizationId: organization.id, branchId: branch.id, token: owner.token };
};

describe('one clinic cannot reach another clinic (WP-13 T082-02)', () => {
  let a: Clinic;
  let b: Clinic;

  beforeAll(async () => {
    await resetDb();
    fixClock('2026-02-10');
    const seeded = await seedOrgBranchAdmin();
    a = { organizationId: seeded.organizationId, branchId: seeded.branchId, token: await loginAs(app) };
    b = await secondClinic('The other clinic');
    for (let i = 0; i < 2; i += 1) await newPatient({ branchId: a.branchId, registered: REGISTERED });
    for (let i = 0; i < 5; i += 1) await newPatient({ branchId: b.branchId, registered: REGISTERED });
  });
  afterAll(async () => {
    realClock();
    await disconnectDb();
  });

  it('answers with the caller\'s own clinic, not the sum of every clinic', async () => {
    const mine = await overview(a.token).expect(200);
    const theirs = await overview(b.token).expect(200);

    expect(registrations(mine.body)).toBe(2);
    expect(registrations(theirs.body)).toBe(5);
  });

  it('does not move when another clinic registers patients, which is the difference a caller could take', async () => {
    const before = registrations((await overview(a.token).expect(200)).body);

    for (let i = 0; i < 3; i += 1) await newPatient({ branchId: b.branchId, registered: REGISTERED });

    // The second clinic's own answer moves - so the rows are really there and this is not a case that passes because nothing changed.
    expect(registrations((await overview(b.token).expect(200)).body)).toBe(8);
    // And the first clinic's answer is the same number it was, not two more.
    expect(registrations((await overview(a.token).expect(200)).body)).toBe(before);
    expect(before).toBe(2);
  });

  it('refuses another clinic\'s branch as absent, because the branch is looked up inside the caller\'s own clinic', async () => {
    // Not 403 and not an empty answer: the branch does not exist for this caller, which is the same answer a made-up id gets.
    await overview(a.token, `&branch_id=${b.branchId}`).expect(404);
    // And the other clinic's own owner can still ask for it, so the 404 is about the caller and not about the id.
    await overview(b.token, `&branch_id=${b.branchId}`).expect(200);
  });
});
