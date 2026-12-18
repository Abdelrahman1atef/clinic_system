import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { ADMIN_PASSWORD, bearer, createUserWithRoles, loginAs, provisionRoles, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import { inDays, overrideLimit, useLimits } from './helpers';

/**
 * 028 T051 (FR-022, contracts/clinic-api-changes.md *Plan*): `GET /plan` shows the clinic its plan, modules, limits with their
 * use, live overrides, trial days and where to ask for more — to the holders of Plan Read (Owner, Admin) only — and one
 * clinic never sees another's usage.
 */
describe('GET /plan', () => {
  let a: SeededContext;
  let ownerA: string;
  let ownerB: string;

  beforeAll(async () => {
    await resetDb();
    a = await seedOrgBranchAdmin();
    ownerA = await loginAs(app);

    const orgB = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Other Clinic', email: 'other@test.clinic', phone: '+966500000001' } });
    const branchB = await prisma.branch.create({ data: { organization_id: orgB.id, name: 'Other main', code: 'OTH', is_main: true } });
    const rolesB = await provisionRoles(orgB.id);
    for (const email of ['b1@other.clinic', 'b2@other.clinic', 'b3@other.clinic']) {
      await prisma.user.create({
        data: {
          organization_id: orgB.id, branch_id: branchB.id, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: 'B', last_name: 'User',
          user_roles: { create: [{ role_id: rolesB.owner }] },
        },
      });
    }
    ownerB = await loginAs(app, 'b1@other.clinic');
    await useLimits(orgB.id, { users: 7, providers: null, branches: 1, messages_per_month: 100, storage_bytes: 1000 });
    await useLimits(a.organizationId, { users: 5, providers: 2, branches: 3, messages_per_month: null, storage_bytes: null });
    await overrideLimit(a.organizationId, 'providers', 6, inDays(20));
    await prisma.organization.update({ where: { id: a.organizationId }, data: { trial_ends_at: inDays(9) } });
  });
  afterAll(disconnectDb);

  it('answers the plan, every module, the five limits with use, the override and the trial days', async () => {
    const res = await request(app).get('/api/v1/plan').set(bearer(ownerA));
    expect(res.status).toBe(200);
    const data = res.body.data;
    expect(data.plan).toMatchObject({ name: 'Limited', code: expect.stringMatching(/^limits_/) });
    expect(data.plan).not.toHaveProperty('limits');
    expect(data.limits).toEqual([
      { key: 'users', allowed: 5, used: 1 },
      { key: 'providers', allowed: 6, used: 0 },
      { key: 'branches', allowed: 3, used: 1 },
      { key: 'messages_per_month', allowed: null, used: 0 },
      { key: 'storage_bytes', allowed: null, used: 0 },
    ]);
    expect(data.overrides).toEqual([expect.objectContaining({ limit_key: 'providers', value: 6 })]);
    expect(data.trial_days_left).toBe(9);
    expect(data.upgrade_hint).toHaveProperty('email');
    const patients = data.modules.find((m: { key: string }) => m.key === 'core.patients');
    expect(patients).toMatchObject({ name: 'Patients', entitled: true, read_only: false });
    expect(data.modules.length).toBeGreaterThan(10);
  });

  it('shows a module outside the plan as not included, and a records module as read-only', async () => {
    const plan = await prisma.plan.create({ data: { code: 'slim', name: 'Slim', name_ar: 'خفيفة', limits: {}, module_keys: ['core.patients'] } });
    await prisma.organization.update({ where: { id: a.organizationId }, data: { plan_id: plan.id } });
    await entitlementService.bust(a.organizationId);
    const res = await request(app).get('/api/v1/plan').set(bearer(ownerA));
    const byKey = Object.fromEntries(res.body.data.modules.map((m: { key: string }) => [m.key, m]));
    expect(byKey['core.billing']).toMatchObject({ entitled: false, read_only: true });
    expect(byKey['core.followups']).toMatchObject({ entitled: false, read_only: false });
  });

  it('never shows one clinic the usage of another', async () => {
    const mine = await request(app).get('/api/v1/plan').set(bearer(ownerA));
    const theirs = await request(app).get('/api/v1/plan').set(bearer(ownerB));
    expect(theirs.status).toBe(200);
    const users = (res: request.Response) => res.body.data.limits.find((l: { key: string }) => l.key === 'users');
    expect(users(mine)).toMatchObject({ used: 1 });
    expect(users(theirs)).toMatchObject({ allowed: 7, used: 3 });
    expect(theirs.body.data.overrides).toEqual([]);
    expect(theirs.body.data.trial_days_left).toBeNull();
  });

  it('is refused to roles without Plan Read', async () => {
    const doctor = await createUserWithRoles(app, a, ['doctor']);
    expect((await request(app).get('/api/v1/plan').set(bearer(doctor.token))).status).toBe(403);
    expect((await request(app).get('/api/v1/plan')).status).toBe(401);
  });
});
