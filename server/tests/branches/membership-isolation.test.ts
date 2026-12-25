import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { ADMIN_PASSWORD, bearer, createUserWithRoles, loginAs, sameSite, sessionCookieOf } from '../setup/auth';
import type { SystemRoleSlug } from '../../src/config/permissions';
import { createClinic, addMembership } from '../setup/identity';
import { identityOf } from '../setup/mfa';
import { seedCycleContext, createAppointment, today, type CycleContext } from '../cycle/fixtures';
import { msg } from '../setup/i18n';

/**
 * 079 (WP-12 T078-02, SCALE-03): one person, two clinics, and the branches they work in.
 *
 * Two rules are asserted here, both of them rules the product already implements - this file is the coverage that says
 * so, not a feature.
 *
 * 1. **A member has one default branch and any number of worked branches.** The default is `users.branch_id`; the worked
 *    set is `user_branches` (`UserBranch`). The set is per membership, so the same person in a second clinic has that
 *    clinic's branches and none of the first clinic's.
 * 2. **A membership switch changes the organisation context of every subsequent read, and no response merges two
 *    clinics.** SCALE-03 in `work-packages/wp-12/acceptance.md` §3, and it is new coverage: `server/tests/branches/`
 *    held no isolation test, and `server/tests/config/single-tenant.test.ts` is deployment configuration rather than
 *    branch isolation.
 *
 * `server/tests/identity/identity.test.ts` already proves the switch itself and that a patient of the other clinic is a
 * 404. What it does not cover, and what this file adds, is the branch side of the same boundary: a branch id, an
 * appointment, an encounter and an invoice, in both directions, plus a scan of the raw JSON rather than the typed
 * fields, because a leak would most likely arrive in a field nobody thought to type.
 *
 * **Not covered, and named rather than faked:** acceptance §3 assertion 5 asks the same of `BranchSpecialty` and
 * `Department` ids. Neither table exists yet - T079-01 and T080-01 own them - so there is nothing to assert against.
 */
const PERSON = 'both-clinics@test.clinic';

let a: CycleContext;
let b: Awaited<ReturnType<typeof createClinic>>;
let identityId: string;
/** The person's membership row in clinic A and in clinic B. */
let memberA: string;
let memberB: string;
/** Clinic A's second and third branches, both worked by the person. */
let north: string;
let east: string;
/** One row of every kind, per clinic. */
let aAppointment: string;
let aEncounter: string;
let aInvoice: string;
let bPatient: string;
let bEncounter: string;
let bInvoice: string;

const get = (path: string, token: string) => request(app).get(`/api/v1${path}`).set(bearer(token));
const post = (path: string, token: string, body: object = {}) => request(app).post(`/api/v1${path}`).set(bearer(token)).send(body);

/** A user of a clinic that is not a `SeededContext` (a second clinic has no owner seeded for it). */
const userIn = async (clinic: { organizationId: string; branchId: string; roles: Record<string, string> }, slugs: SystemRoleSlug[], email: string) => {
  const user = await prisma.user.create({
    data: {
      organization_id: clinic.organizationId,
      branch_id: clinic.branchId,
      email,
      password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: slugs[0] ?? 'NoRole',
      last_name: 'User',
      user_roles: { create: slugs.map((slug) => ({ role_id: clinic.roles[slug] })) },
    },
  });
  return { userId: user.id, token: await loginAs(app, email) };
};

/** A fresh session for one of the person's memberships (the last-used clinic decides which one a password sign-in opens). */
const tokenFor = async (membershipId: string): Promise<string> => {
  await prisma.identity.update({ where: { id: identityId }, data: { last_membership_id: membershipId } });
  const res = await request(app).post('/api/v1/auth/login').send({ email: PERSON, password: ADMIN_PASSWORD });
  if (res.status !== 200) throw new Error(`sign-in failed (${res.status}): ${JSON.stringify(res.body)}`);
  return res.body.data.token as string;
};

beforeAll(async () => {
  await resetDb();
  a = await seedCycleContext(app);
  b = await createClinic('Second Clinic');

  // The person: an admin in clinic A, and a second membership of the same identity in clinic B.
  const inA = await createUserWithRoles(app, a, ['admin'], PERSON);
  memberA = inA.userId;
  identityId = await identityOf(memberA);
  memberB = (await addMembership(identityId, b, ['admin'])).id;

  // Any number of worked branches: two beyond the default, which stays clinic A's main branch.
  north = (await prisma.branch.create({ data: { organization_id: a.organizationId, name: 'North', name_ar: 'الشمال', code: 'NORTH' } })).id;
  east = (await prisma.branch.create({ data: { organization_id: a.organizationId, name: 'East', name_ar: 'الشرق', code: 'EAST' } })).id;
  await prisma.userBranch.createMany({
    data: [
      { organization_id: a.organizationId, user_id: memberA, branch_id: north },
      { organization_id: a.organizationId, user_id: memberA, branch_id: east },
    ],
  });

  // Clinic A's rows.
  aAppointment = (await createAppointment(a, { startTime: '09:30' })).id;
  aEncounter = (
    await prisma.encounter.create({
      data: {
        organization_id: a.organizationId, branch_id: a.branchId, patient_id: a.patientId, provider_id: a.doctor.id, created_by: a.doctor.id,
        encounter_number: 'E-A-1', encounter_date: new Date(), status: 'in_progress',
      },
    })
  ).id;
  aInvoice = (await post('/invoices', a.accountant.token, { patient_id: a.patientId, items: [{ description: 'Consultation', unit_price: 100 }] })).body.data.id;

  // Clinic B's rows, created with clinic B's own people.
  const bAccountant = await userIn(b, ['accountant'], 'accountant@second.test');
  const bPatientRow = await prisma.patient.create({ data: { branch_id: b.branchId, patient_number: 'B-1', first_name: 'Bilal', last_name: 'Second', phone: '+966500009001' } });
  bPatient = bPatientRow.id;
  bEncounter = (
    await prisma.encounter.create({
      data: {
        organization_id: b.organizationId, branch_id: b.branchId, patient_id: bPatient, provider_id: bAccountant.userId, created_by: bAccountant.userId,
        encounter_number: 'E-B-1', encounter_date: new Date(), status: 'in_progress',
      },
    })
  ).id;
  bInvoice = (await post('/invoices', bAccountant.token, { patient_id: bPatient, items: [{ description: 'Consultation', unit_price: 250 }] })).body.data.id;
});
afterAll(disconnectDb);

describe('one default branch, any number of worked branches', () => {
  it('keeps the default in `users.branch_id` and the worked set in `user_branches`, and the set has no ceiling', async () => {
    const read = await get(`/users/${memberA}`, a.ownerToken);
    expect(read.status).toBe(200);
    expect(read.body.data.branch_id).toBe(a.branchId);
    expect([...read.body.data.branch_ids].sort()).toEqual([a.branchId, north, east].sort());
    // The default is one branch and it did not move when the worked set grew.
    expect((await prisma.user.findUniqueOrThrow({ where: { id: memberA } })).branch_id).toBe(a.branchId);
    expect(await prisma.userBranch.count({ where: { user_id: memberA } })).toBe(2);
  });

  it('gives the same person a separate worked set in the second clinic', async () => {
    const ownerB = await userIn(b, ['owner'], 'owner@second.test');
    const read = await get(`/users/${memberB}`, ownerB.token);
    expect(read.status).toBe(200);
    expect(read.body.data.branch_id).toBe(b.branchId);
    expect(read.body.data.branch_ids).toEqual([b.branchId]);
    // Not one branch of clinic A reaches the second membership's row.
    expect(JSON.stringify(read.body.data)).not.toContain(a.branchId);
    expect(JSON.stringify(read.body.data)).not.toContain(north);
    expect(JSON.stringify(read.body.data)).not.toContain(east);
  });
});

describe('a membership switch changes the organisation of every later read', () => {
  it('lists both clinics and moves the session, branch list included', async () => {
    const tokenA = await tokenFor(memberA);
    const list = await get('/auth/memberships', tokenA);
    expect(list.status).toBe(200);
    expect(list.body.data.map((m: { user_id: string }) => m.user_id).sort()).toEqual([memberA, memberB].sort());

    const signIn = await request(app).post('/api/v1/auth/login').send({ email: PERSON, password: ADMIN_PASSWORD });
    const switched = await request(app).post('/api/v1/auth/switch').set(bearer(tokenA)).set(sameSite()).set('Cookie', sessionCookieOf(signIn)).send({ user_id: memberB });
    expect(switched.status).toBe(200);
    expect(switched.body.data.user.organization_id).toBe(b.organizationId);
    // The switcher's list is the new clinic's, and only the new clinic's.
    expect(switched.body.data.user.branches.map((x: { id: string }) => x.id)).toEqual([b.branchId]);
  });

  it('answers the other clinic\'s patient, branch, appointment, encounter and invoice with 404, not 403', async () => {
    const tokenB = await tokenFor(memberB);
    for (const path of [`/patients/${a.patientId}`, `/branches/${a.branchId}`, `/appointments/${aAppointment}`, `/encounters/${aEncounter}`, `/invoices/${aInvoice}`]) {
      const res = await get(path, tokenB);
      expect({ path, status: res.status }).toEqual({ path, status: 404 });
    }
    // And the other way round, so neither direction is assumed from the first.
    const tokenA = await tokenFor(memberA);
    for (const path of [`/patients/${bPatient}`, `/branches/${b.branchId}`, `/encounters/${bEncounter}`, `/invoices/${bInvoice}`]) {
      const res = await get(path, tokenA);
      expect({ path, status: res.status }).toEqual({ path, status: 404 });
    }
  });

  it('reads its own clinic\'s rows in the same session, so the 404s above are not a session that sees nothing', async () => {
    const tokenB = await tokenFor(memberB);
    expect((await get(`/patients/${bPatient}`, tokenB)).status).toBe(200);
    expect((await get(`/branches/${b.branchId}`, tokenB)).status).toBe(200);
    expect((await get(`/invoices/${bInvoice}`, tokenB)).status).toBe(200);
    expect((await get(`/encounters/${bEncounter}`, tokenB)).status).toBe(200);
  });

  it('refuses a branch id from the other clinic wherever a branch is named', async () => {
    const tokenB = await tokenFor(memberB);
    for (const path of [`/appointments?date=${today()}&branch_id=${north}`, `/appointments/today?branch_id=${north}`, `/waitlist?branch_id=${north}`]) {
      const res = await get(path, tokenB);
      expect({ path, status: res.status, message: res.body.message }).toEqual({ path, status: 404, message: msg('errors.branch_not_found') });
    }
  });

  it('carries no id from the other clinic in any list body, read as raw JSON', async () => {
    const idsOfA = [a.patientId, a.branchId, north, east, aAppointment, aEncounter, aInvoice, a.doctor.id, a.accountant.id, a.receptionist.id];
    const idsOfB = [bPatient, b.branchId, bEncounter, bInvoice];
    const reads = [`/patients/search?q=a`, `/appointments?date=${today()}`, '/appointments/today', '/branches', '/invoices', '/encounters', '/users'];
    const tokenB = await tokenFor(memberB);
    for (const path of reads) {
      const res = await get(path, tokenB);
      expect({ path, status: res.status }).toEqual({ path, status: 200 });
      const raw = JSON.stringify(res.body);
      expect({ path, leaked: idsOfA.filter((id) => raw.includes(id)) }).toEqual({ path, leaked: [] });
    }
    const tokenA = await tokenFor(memberA);
    for (const path of reads) {
      const res = await get(path, tokenA);
      expect({ path, status: res.status }).toEqual({ path, status: 200 });
      const raw = JSON.stringify(res.body);
      expect({ path, leaked: idsOfB.filter((id) => raw.includes(id)) }).toEqual({ path, leaked: [] });
    }
  });
});
