import request from 'supertest';
import app from '../../src/app';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';
import { ENTERPRISE_PLAN_ID } from '../../src/shared/plan-defaults';
import { MODULE_KEYS } from '../../src/config/modules';

/**
 * 028 T039 (FR-014–FR-017, MVP v1.23 §25 P34): the operator manages plans — create with validated module keys and a
 * case-insensitively unique code, edit with a stale-version check, retire / unretire, delete only a plan that was never
 * assigned, and assign a plan to a clinic with a reason (step-up), which writes the history row and busts entitlements.
 */
let ctx: SeededContext;
let owner: PlatformSessionInfo;
let support: PlatformSessionInfo;
let finance: PlatformSessionInfo;
let viewer: PlatformSessionInfo;

const sessionFor = async (role: 'platform_owner' | 'platform_support' | 'platform_finance' | 'platform_viewer') => {
  const session = await platformSignIn(app, await createAdmin({ role }));
  await stepUp(app, session);
  return session;
};

const LIMITS = { users: 5, providers: 2, branches: 1, messages_per_month: 500, storage_bytes: null };
const body = (patch: Record<string, unknown> = {}) => ({
  code: 'clinic_plan', name: 'Clinic', name_ar: 'عيادة', price_monthly: 549, price_yearly: 5490, limits: LIMITS,
  module_keys: ['core.patients', 'core.billing'], is_public: true, sort_order: 2, ...patch,
});
const create = (session: PlatformSessionInfo, patch: Record<string, unknown> = {}) =>
  request(app).post(`${PLATFORM_API}/plans`).set(platformBearer(session.token)).send(body(patch));
const assign = (session: PlatformSessionInfo, plan_id: string, reason: string | null = 'Upgrade agreed', id: string = ctx.organizationId) =>
  request(app).put(`${PLATFORM_API}/tenants/${id}/plan`).set(platformBearer(session.token)).send(reason === null ? { plan_id } : { plan_id, reason });

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  [owner, support, finance, viewer] = [await sessionFor('platform_owner'), await sessionFor('platform_support'), await sessionFor('platform_finance'), await sessionFor('platform_viewer')];
});
beforeEach(async () => {
  await prisma.organizationPlanChange.deleteMany({});
  await prisma.organization.update({ where: { id: ctx.organizationId }, data: { plan_id: ENTERPRISE_PLAN_ID } });
  await prisma.plan.deleteMany({ where: { id: { not: ENTERPRISE_PLAN_ID } } });
  await entitlementService.bust(ctx.organizationId);
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('modules list', () => {
  it('lists every module with kind, specialty and resources, to every role', async () => {
    const res = await request(app).get(`${PLATFORM_API}/modules`).set(platformBearer(viewer.token));
    expect(res.status).toBe(200);
    expect(res.body.data.map((m: { key: string }) => m.key)).toEqual(MODULE_KEYS);
    expect(res.body.data[0]).toEqual(expect.objectContaining({ key: 'core.patients', kind: 'essential', specialty: 'core' }));
  });
});

describe('create', () => {
  it('creates a plan with limits and modules and answers 201', async () => {
    const res = await create(owner);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ code: 'clinic_plan', name: 'Clinic', name_ar: 'عيادة', status: 'active', is_public: true, limits: LIMITS });
    expect(res.body.data.module_keys).toEqual(['core.patients', 'core.billing']);
    expect(Number(res.body.data.price_monthly)).toBe(549);
  });

  it('refuses an unknown module key with 422 and names it', async () => {
    const res = await create(owner, { module_keys: ['core.patients', 'made.up'] });
    expect(res.status).toBe(422);
    expect(res.body.message).toContain('made.up');
  });

  it('refuses a code that differs only by case with 409 plan_code_taken', async () => {
    expect((await create(owner)).status).toBe(201);
    const again = await create(owner, { code: 'CLINIC_PLAN' });
    expect(again.status).toBe(409);
    expect(again.body.message).toMatch(/already exists/);
  });

  it('refuses a negative limit, a fractional limit and a bad code', async () => {
    expect((await create(owner, { limits: { ...LIMITS, users: -1 } })).status).toBe(422);
    expect((await create(owner, { limits: { ...LIMITS, users: 1.5 } })).status).toBe(422);
    expect((await create(owner, { code: 'Bad Code!' })).status).toBe(422);
  });

  it('writes a plan.create audit entry', async () => {
    const res = await create(owner);
    await settle();
    const entry = await prisma.platformAuditLog.findFirstOrThrow({ where: { action: 'plan.create' }, orderBy: { created_at: 'desc' } });
    expect(entry).toMatchObject({ outcome: 'success', target_id: res.body.data.id, role: 'platform_owner' });
  });
});

describe('list and edit', () => {
  it('lists plans with how many clinics use each, filterable by status', async () => {
    const created = (await create(owner)).body.data;
    await create(owner, { code: 'second' });
    await request(app).post(`${PLATFORM_API}/plans/${created.id}/retire`).set(platformBearer(owner.token));
    const all = await request(app).get(`${PLATFORM_API}/plans`).set(platformBearer(finance.token));
    expect(all.status).toBe(200);
    const enterprise = all.body.data.find((p: { id: string }) => p.id === ENTERPRISE_PLAN_ID);
    expect(enterprise.tenants_count).toBe(1);
    const retired = await request(app).get(`${PLATFORM_API}/plans?status=retired`).set(platformBearer(viewer.token));
    expect(retired.body.data.map((p: { code: string }) => p.code)).toEqual(['clinic_plan']);
  });

  it('edits any field but the code and moves updated_at', async () => {
    const created = (await create(owner)).body.data;
    const res = await request(app).patch(`${PLATFORM_API}/plans/${created.id}`).set(platformBearer(owner.token))
      .send({ updated_at: created.updated_at, name: 'Clinic Plus', limits: { ...LIMITS, users: 8 }, module_keys: ['core.patients'] });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ code: 'clinic_plan', name: 'Clinic Plus', limits: { ...LIMITS, users: 8 }, module_keys: ['core.patients'] });
    expect(res.body.data.updated_at).not.toBe(created.updated_at);
  });

  it('refuses a stale updated_at with 409 stale_version', async () => {
    const created = (await create(owner)).body.data;
    const patch = (name: string) => request(app).patch(`${PLATFORM_API}/plans/${created.id}`).set(platformBearer(owner.token)).send({ updated_at: created.updated_at, name });
    expect((await patch('First')).status).toBe(200);
    const stale = await patch('Second');
    expect(stale.status).toBe(409);
    expect(stale.body.message).toMatch(/changed by someone else/);
    expect((await prisma.plan.findUniqueOrThrow({ where: { id: created.id } })).name).toBe('First');
  });

  it('refuses to change the code', async () => {
    const created = (await create(owner)).body.data;
    const res = await request(app).patch(`${PLATFORM_API}/plans/${created.id}`).set(platformBearer(owner.token)).send({ updated_at: created.updated_at, code: 'other' });
    expect(res.status).toBe(422);
  });

  it('editing a plan clears the cached entitlements of its clinics', async () => {
    const plan = (await create(owner, { module_keys: ['core.patients', 'core.billing'] })).body.data;
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { plan_id: plan.id } });
    expect((await entitlementService.resolve(ctx.organizationId)).modules).toContain('core.billing');
    await request(app).patch(`${PLATFORM_API}/plans/${plan.id}`).set(platformBearer(owner.token)).send({ updated_at: plan.updated_at, module_keys: ['core.patients'] });
    expect((await entitlementService.resolve(ctx.organizationId)).modules).not.toContain('core.billing');
  });
});

describe('retire, unretire, delete', () => {
  it('retires and unretires', async () => {
    const plan = (await create(owner)).body.data;
    const retired = await request(app).post(`${PLATFORM_API}/plans/${plan.id}/retire`).set(platformBearer(owner.token));
    expect(retired.body.data.status).toBe('retired');
    const back = await request(app).post(`${PLATFORM_API}/plans/${plan.id}/unretire`).set(platformBearer(owner.token));
    expect(back.body.data.status).toBe('active');
  });

  it('deletes a plan nobody had', async () => {
    const plan = (await create(owner)).body.data;
    const res = await request(app).delete(`${PLATFORM_API}/plans/${plan.id}`).set(platformBearer(owner.token));
    expect(res.status).toBe(204);
    expect(await prisma.plan.count({ where: { id: plan.id } })).toBe(0);
  });

  it('refuses to delete a plan that is assigned now with 409 plan_in_use', async () => {
    const plan = (await create(owner)).body.data;
    expect((await assign(owner, plan.id)).status).toBe(200);
    const res = await request(app).delete(`${PLATFORM_API}/plans/${plan.id}`).set(platformBearer(owner.token));
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/cannot be deleted/);
  });

  it('refuses to delete a plan that was ever assigned, even after the clinic moved on', async () => {
    const plan = (await create(owner)).body.data;
    await assign(owner, plan.id);
    await assign(owner, ENTERPRISE_PLAN_ID, 'Moved back');
    const res = await request(app).delete(`${PLATFORM_API}/plans/${plan.id}`).set(platformBearer(owner.token));
    expect(res.status).toBe(409);
    expect(await prisma.plan.count({ where: { id: plan.id } })).toBe(1);
  });
});

describe('assign a plan to a clinic', () => {
  it('moves the clinic, writes the history row and clears the entitlement cache', async () => {
    const plan = (await create(owner, { module_keys: ['core.patients'] })).body.data;
    expect((await entitlementService.resolve(ctx.organizationId)).modules).toContain('core.billing');
    const res = await assign(finance, plan.id, 'Downgrade requested');
    expect(res.status).toBe(200);
    expect(res.body.data.plan).toMatchObject({ id: plan.id, code: 'clinic_plan' });
    expect(res.body.data.history_entry).toMatchObject({ from_plan_id: ENTERPRISE_PLAN_ID, to_plan_id: plan.id, reason: 'Downgrade requested' });
    const rows = await prisma.organizationPlanChange.findMany({ where: { organization_id: ctx.organizationId } });
    expect(rows).toHaveLength(1);
    expect(rows[0].platform_admin_id).toBeTruthy();
    expect((await entitlementService.resolve(ctx.organizationId)).modules).not.toContain('core.billing');
    await settle();
    const entry = await prisma.platformAuditLog.findFirstOrThrow({ where: { action: 'tenant.plan', organization_id: ctx.organizationId }, orderBy: { created_at: 'desc' } });
    expect(entry).toMatchObject({ outcome: 'success', reason: 'Downgrade requested', role: 'platform_finance' });
  });

  it('shows the plan and its history on the clinic detail', async () => {
    const plan = (await create(owner)).body.data;
    await assign(owner, plan.id);
    const res = await request(app).get(`${PLATFORM_API}/tenants/${ctx.organizationId}`).set(platformBearer(viewer.token));
    expect(res.body.data.tenant.plan).toMatchObject({ id: plan.id, code: 'clinic_plan' });
    expect(res.body.data.tenant.plan_history[0]).toMatchObject({ to_plan_id: plan.id, reason: 'Upgrade agreed' });
  });

  it('needs a reason', async () => {
    const plan = (await create(owner)).body.data;
    expect((await assign(owner, plan.id, null)).status).toBe(400);
  });

  it('refuses a retired plan with 409 plan_retired', async () => {
    const plan = (await create(owner)).body.data;
    await request(app).post(`${PLATFORM_API}/plans/${plan.id}/retire`).set(platformBearer(owner.token));
    const res = await assign(owner, plan.id);
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/retired/);
  });

  it('refuses an unknown plan and an unknown clinic with 404', async () => {
    expect((await assign(owner, '00000000-0000-4000-8000-0000000000aa')).status).toBe(404);
    const plan = (await create(owner)).body.data;
    expect((await assign(owner, plan.id, 'x reason', '00000000-0000-4000-8000-0000000000aa')).status).toBe(404);
  });

  it('assigning the plan the clinic already has changes nothing', async () => {
    const res = await assign(owner, ENTERPRISE_PLAN_ID);
    expect(res.status).toBe(200);
    expect(await prisma.organizationPlanChange.count({ where: { organization_id: ctx.organizationId } })).toBe(0);
  });
});

describe('roles', () => {
  it('only the owner writes plans; every role reads them', async () => {
    for (const session of [support, finance, viewer]) {
      expect((await create(session)).status).toBe(403);
      expect((await request(app).get(`${PLATFORM_API}/plans`).set(platformBearer(session.token))).status).toBe(200);
    }
    expect((await create(owner)).status).toBe(201);
  });

  it('assigning needs tenants:plan — owner and finance yes, support and viewer no', async () => {
    const plan = (await create(owner)).body.data;
    expect((await assign(support, plan.id)).status).toBe(403);
    expect((await assign(viewer, plan.id)).status).toBe(403);
    expect((await assign(finance, plan.id)).status).toBe(200);
  });

  it('a write without a fresh code is refused', async () => {
    const fresh = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
    const res = await request(app).post(`${PLATFORM_API}/plans`).set(platformBearer(fresh.token)).send(body());
    expect([401, 403]).toContain(res.status);
  });
});
