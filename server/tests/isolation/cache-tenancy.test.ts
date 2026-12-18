import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, loginAs, bearer, SeededContext, ADMIN_PASSWORD } from '../setup/auth';
import { availabilityPrefixes, appointmentsTodayKey, dashboardPrefix, patientProfileKey, patientSearchPrefix, reportKey } from '../../src/shared/cache';

/**
 * 026 (R17, FR-014, SC-006): every cache key starts with its organisation. Two independent organisations warm the
 * same *shape* of read (profile, search, calendar day, dashboard, a report) and never see one another's cached
 * answer; every write path clears only its own organisation's keys.
 */
const seedOrg = async (email: string): Promise<SeededContext> => {
  const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: `Tenancy ${email}`, email, phone: '+966500000001' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN', is_main: true } });
  const roles = await provisionRoles(organization.id);
  const user = await prisma.user.create({
    data: {
      organization_id: organization.id,
      branch_id: branch.id,
      email,
      password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: 'Admin',
      last_name: 'User',
      user_roles: { create: [{ role_id: roles.owner }] },
    },
  });
  return { organizationId: organization.id, branchId: branch.id, roleId: roles.owner, userId: user.id, roles };
};

describe('cache tenancy (R17, FR-014, SC-006)', () => {
  let orgA: SeededContext;
  let orgB: SeededContext;
  let tokenA: string;
  let tokenB: string;
  let patientA: string;

  beforeAll(async () => {
    await resetDb();
    orgA = await seedOrg('owner-a@tenancy.test');
    orgB = await seedOrg('owner-b@tenancy.test');
    tokenA = await loginAs(app, 'owner-a@tenancy.test', ADMIN_PASSWORD);
    tokenB = await loginAs(app, 'owner-b@tenancy.test', ADMIN_PASSWORD);

    const created = await request(app)
      .post('/api/v1/patients')
      .set(bearer(tokenA))
      .send({ branch_id: orgA.branchId, first_name: 'Alice', last_name: 'Aorg', phone: '+966500001111', date_of_birth: '1990-01-01', gender: 'female' });
    patientA = created.body.data.id;
  });
  afterAll(disconnectDb);

  it('builds a different key for the same branch/patient id under each organisation (the structural guarantee)', () => {
    const SAME_BRANCH = 'branch-shape-shared';
    const SAME_PATIENT = 'patient-shape-shared';
    expect(availabilityPrefixes(orgA.organizationId, SAME_BRANCH)).not.toEqual(availabilityPrefixes(orgB.organizationId, SAME_BRANCH));
    expect(appointmentsTodayKey(orgA.organizationId, SAME_BRANCH, '2026-10-09')).not.toBe(appointmentsTodayKey(orgB.organizationId, SAME_BRANCH, '2026-10-09'));
    expect(dashboardPrefix(orgA.organizationId, SAME_BRANCH)).not.toBe(dashboardPrefix(orgB.organizationId, SAME_BRANCH));
    expect(patientProfileKey(orgA.organizationId, SAME_PATIENT)).not.toBe(patientProfileKey(orgB.organizationId, SAME_PATIENT));
    expect(patientSearchPrefix(orgA.organizationId, SAME_BRANCH)).not.toBe(patientSearchPrefix(orgB.organizationId, SAME_BRANCH));
    expect(reportKey(orgA.organizationId, 'patients')).not.toBe(reportKey(orgB.organizationId, 'patients'));
    // Every builder's key starts with its own organisation.
    for (const key of [
      availabilityPrefixes(orgA.organizationId, SAME_BRANCH)[0],
      dashboardPrefix(orgA.organizationId, SAME_BRANCH),
      patientProfileKey(orgA.organizationId, SAME_PATIENT),
      reportKey(orgA.organizationId, 'patients'),
    ]) {
      expect(key.startsWith(`org:${orgA.organizationId}:`)).toBe(true);
    }
  });

  it('never serves organisation B a patient profile cached under organisation A', async () => {
    // Warm A's profile cache.
    const warm = await request(app).get(`/api/v1/patients/${patientA}`).set(bearer(tokenA));
    expect(warm.status).toBe(200);
    expect(await redis.exists(patientProfileKey(orgA.organizationId, patientA))).toBe(1);

    // B asking for the same (leaked) id never finds it — not from the database, and not from A's cache either,
    // because B's lookup is keyed under org:<B>:... which was never populated.
    expect(await redis.exists(patientProfileKey(orgB.organizationId, patientA))).toBe(0);
    const asB = await request(app).get(`/api/v1/patients/${patientA}`).set(bearer(tokenB));
    expect(asB.status).toBe(404);
    expect(await redis.exists(patientProfileKey(orgB.organizationId, patientA))).toBe(0);
  });

  it('never serves organisation B a patient search cached under organisation A', async () => {
    const warm = await request(app).get('/api/v1/patients/search').query({ q: 'Alice' }).set(bearer(tokenA));
    expect(warm.status).toBe(200);
    expect(warm.body.data).toHaveLength(1);

    const asB = await request(app).get('/api/v1/patients/search').query({ q: 'Alice' }).set(bearer(tokenB));
    expect(asB.status).toBe(200);
    expect(asB.body.data).toHaveLength(0); // org B has no "Alice" — A's cached answer never leaked across
  });

  it('keeps each organisation\'s dashboard cache independent and clears only its own on a write', async () => {
    const date = '2026-10-09';
    const dashA1 = await request(app).get('/api/v1/reports/dashboard').query({ date }).set(bearer(tokenA));
    expect(dashA1.status).toBe(200);
    const dashB1 = await request(app).get('/api/v1/reports/dashboard').query({ date }).set(bearer(tokenB));
    expect(dashB1.status).toBe(200);

    expect(await redis.keys(`${dashboardPrefix(orgA.organizationId, orgA.branchId)}*`)).not.toHaveLength(0);
    expect(await redis.keys(`${dashboardPrefix(orgB.organizationId, orgB.branchId)}*`)).not.toHaveLength(0);

    // A books a patient (a write that invalidates A's dashboard) — B's cached dashboard keys must survive untouched.
    const beforeB = await redis.keys(`${dashboardPrefix(orgB.organizationId, orgB.branchId)}*`);
    await request(app)
      .post('/api/v1/patients')
      .set(bearer(tokenA))
      .send({ branch_id: orgA.branchId, first_name: 'Bob', last_name: 'Aorg', phone: '+966500002222', date_of_birth: '1991-01-01', gender: 'male' });

    expect(await redis.keys(`${dashboardPrefix(orgA.organizationId, orgA.branchId)}*`)).toHaveLength(0);
    const afterB = await redis.keys(`${dashboardPrefix(orgB.organizationId, orgB.branchId)}*`);
    expect(afterB.sort()).toEqual(beforeB.sort());
  });
});
