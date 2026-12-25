import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, loginAs, bearer, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { bust } from '../../src/modules/entitlement/entitlement.service';

/**
 * 079 WP-15 T098-05 (G56 FR-057, COMM-04, INV-12): the boundary around the access routes is proven, not asserted.
 *
 * Three things are proven here, and each of them is a way the boundary could be wrong while every unit test still passed:
 *  - a clinic cannot see or move another clinic's access: the organisation comes from the session, never from the request;
 *  - every one of the four access states answers for itself, from the state the clinic is actually in;
 *  - the routes are the owner's: another role in the same clinic is refused.
 */
const seedClinic = async (email: string): Promise<SeededContext & { staffToken?: string }> => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: `Boundary ${email}`, email, phone: '+966500000003' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN', is_main: true } });
  const roles = await provisionRoles(organization.id);
  const user = await prisma.user.create({
    data: {
      organization_id: organization.id, branch_id: branch.id, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: 'Owner', last_name: 'User', user_roles: { create: [{ role_id: roles.owner }] },
    },
  });
  return { organizationId: organization.id, branchId: branch.id, roleId: roles.owner, userId: user.id, roles };
};

/** The four effective-access states (spec §3), put in place the way the resolver reads them: the two capability overrides. */
const putInState = async (organizationId: string, actorId: string, state: '00' | '01' | '10' | '11') => {
  for (const [key, enabled] of [['core.inventory', state[0] === '1'], ['core.accounting', state[1] === '1']] as const) {
    await prisma.tenantFeatureOverride.upsert({
      where: { organization_id_key: { organization_id: organizationId, key } },
      create: { organization_id: organizationId, key, enabled, reason: 'boundary test', ends_at: new Date(Date.now() + 86_400_000), set_by: actorId },
      update: { enabled, ends_at: new Date(Date.now() + 86_400_000) },
    });
  }
  await bust(organizationId);
};

describe('the access boundary between two clinics (T098-05)', () => {
  let a: SeededContext;
  let b: SeededContext;
  let tokenA: string;
  let tokenB: string;
  let staffToken: string;

  const as = (token: string) => ({
    get: (path: string) => request(app).get(`/api/v1/entitlements${path}`).set(bearer(token)),
    post: (path: string, body: object = {}, key?: string) => {
      const req = request(app).post(`/api/v1/entitlements${path}`).set(bearer(token));
      return (key ? req.set('Idempotency-Key', key) : req).send(body);
    },
  });

  beforeAll(async () => {
    await resetDb();
    a = await seedClinic('boundary-a@test.clinic');
    b = await seedClinic('boundary-b@test.clinic');
    tokenA = await loginAs(app, 'boundary-a@test.clinic', ADMIN_PASSWORD);
    tokenB = await loginAs(app, 'boundary-b@test.clinic', ADMIN_PASSWORD);

    // A second person in clinic A, holding a role that is not the owner's.
    const staffRole = Object.entries(a.roles).find(([name]) => name !== 'owner')?.[1];
    const staffEmail = 'boundary-staff@test.clinic';
    await prisma.user.create({
      data: {
        organization_id: a.organizationId, branch_id: a.branchId, email: staffEmail, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: 'Staff', last_name: 'User', user_roles: { create: [{ role_id: staffRole ?? a.roles.owner }] },
      },
    });
    staffToken = await loginAs(app, staffEmail, ADMIN_PASSWORD);
  });
  afterAll(disconnectDb);

  it('answers each of the four states for itself, and names the direction that state can take', async () => {
    const expected: Array<['00' | '01' | '10' | '11', string]> = [
      ['00', '10'],
      ['01', '11'],
      ['10', '00'],
      ['11', '01'],
    ];
    for (const [state, to] of expected) {
      await putInState(a.organizationId, a.userId, state);
      const res = await as(tokenA).get(`/preview?to=${to}`);
      expect(res.status).toBe(200);
      expect(res.body.data.direction.from).toBe(state);
      expect(res.body.data.direction.to).toBe(to);
    }
  });

  it('counts a switch against the clinic that made it and against no other', async () => {
    await putInState(a.organizationId, a.userId, '10');
    await putInState(b.organizationId, b.userId, '10');
    const beforeA = (await as(tokenA).get('/revision')).body.data.revision as number;
    const beforeB = (await as(tokenB).get('/revision')).body.data.revision as number;

    const applied = await as(tokenA).post('/transitions', { to: '00', expectedRevision: beforeA }, 'boundary-key-a');
    expect(applied.status).toBe(200);
    expect(applied.body.data.directionId).toBe(4);

    const afterA = await as(tokenA).get('/revision');
    const afterB = await as(tokenB).get('/revision');
    expect(afterA.body.data.revision).toBe(beforeA + 1);
    // The other clinic did not move: its revision is unchanged and its state is still the one it was put in.
    expect(afterB.body.data.revision).toBe(beforeB);
    const previewB = await as(tokenB).get('/preview?to=00');
    expect(previewB.body.data.direction.from).toBe('10');
  });

  it('leaves clinic A where it was when clinic B switches', async () => {
    await putInState(a.organizationId, a.userId, '10');
    await putInState(b.organizationId, b.userId, '10');
    const revisionBeforeA = (await as(tokenA).get('/revision')).body.data.revision as number;
    const revisionBeforeB = (await as(tokenB).get('/revision')).body.data.revision as number;
    const applied = await as(tokenB).post('/transitions', { to: '00', expectedRevision: revisionBeforeB }, 'boundary-key-b');
    expect(applied.status).toBe(200);

    const previewA = await as(tokenA).get('/preview?to=00');
    expect(previewA.body.data.direction.from).toBe('10');
    expect((await as(tokenA).get('/revision')).body.data.revision).toBe(revisionBeforeA);
  });

  it('refuses a second person in the clinic who is not the owner', async () => {
    await putInState(a.organizationId, a.userId, '10');
    const revisionBefore = (await as(tokenA).get('/revision')).body.data.revision as number;
    expect((await as(staffToken).get('/revision')).status).toBe(403);
    expect((await as(staffToken).get('/preview?to=00')).status).toBe(403);
    expect((await as(staffToken).post('/transitions', { to: '00', expectedRevision: revisionBefore }, 'boundary-key-staff')).status).toBe(403);
    // And nothing was applied by the refused attempt.
    expect((await as(tokenA).get('/revision')).body.data.revision).toBe(revisionBefore);
  });

  it('refuses an unauthenticated caller on every route', async () => {
    for (const path of ['/revision', '/preview?to=00']) {
      expect((await request(app).get(`/api/v1/entitlements${path}`)).status).toBe(401);
    }
    expect((await request(app).post('/api/v1/entitlements/transitions').send({ to: '00', expectedRevision: 0 }).set('Idempotency-Key', 'no-token')).status).toBe(401);
  });
});
