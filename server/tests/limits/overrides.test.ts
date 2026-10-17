import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';
import { inDays, overrideLimit, useLimits } from './helpers';

/**
 * 028 T050 (FR-021, contracts/platform-api.md *Plans*): the operator reads a clinic's limits — plan, usage, overrides — and
 * sets or removes an override with a reason and an end date (finance and owner, step-up); the *ending soon* list names limit
 * and feature overrides ending within the window.
 */
let ctx: SeededContext;
let owner: PlatformSessionInfo;
let finance: PlatformSessionInfo;
let support: PlatformSessionInfo;
let viewer: PlatformSessionInfo;

const sessionFor = async (role: 'platform_owner' | 'platform_support' | 'platform_finance' | 'platform_viewer') => {
  const session = await platformSignIn(app, await createAdmin({ role }));
  await stepUp(app, session);
  return session;
};

const limitsUrl = (id: string = ctx.organizationId) => `${PLATFORM_API}/tenants/${id}/limits`;
const put = (session: PlatformSessionInfo, limit: string, body: Record<string, unknown>) =>
  request(app).put(`${limitsUrl()}/${limit}`).set(platformBearer(session.token)).send(body);
const validBody = (patch: Record<string, unknown> = {}) => ({ value: 25, reason: 'Pilot extension agreed', ends_at: inDays(30).toISOString(), ...patch });

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  [owner, finance, support, viewer] = [await sessionFor('platform_owner'), await sessionFor('platform_finance'), await sessionFor('platform_support'), await sessionFor('platform_viewer')];
});
beforeEach(async () => {
  await prisma.tenantLimitOverride.deleteMany({});
  await prisma.tenantFeatureOverride.deleteMany({});
  await useLimits(ctx.organizationId, { users: 10, providers: 3, branches: 2, messages_per_month: 500, storage_bytes: null });
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('reading the limits', () => {
  it('returns the plan, the effective figures, the usage and the overrides to every role that reads clinics', async () => {
    await overrideLimit(ctx.organizationId, 'users', 40, inDays(10));
    const res = await request(app).get(limitsUrl()).set(platformBearer(viewer.token));
    expect(res.status).toBe(200);
    expect(res.body.data.plan).toEqual({ users: 10, providers: 3, branches: 2, messages_per_month: 500, storage_bytes: null });
    expect(res.body.data.effective).toEqual({ users: 40, providers: 3, branches: 2, messages_per_month: 500, storage_bytes: null });
    expect(res.body.data.usage).toMatchObject({ users: 1, providers: 0, branches: 1, messages_per_month: 0, storage_bytes: 0 });
    expect(res.body.data.overrides).toEqual([expect.objectContaining({ limit_key: 'users', value: 40, reason: 'test' })]);
  });

  it('answers 404 for a clinic that does not exist', async () => {
    expect((await request(app).get(limitsUrl('6f1d2c3b-0000-4000-8000-000000000000')).set(platformBearer(viewer.token))).status).toBe(404);
  });
});

describe('setting an override', () => {
  it('stores it, changes the effective limit at once and records the audit entry with the reason', async () => {
    const res = await put(finance, 'users', validBody());
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ limit_key: 'users', value: 25, reason: 'Pilot extension agreed' });
    const detail = await request(app).get(limitsUrl()).set(platformBearer(finance.token));
    expect(detail.body.data.effective.users).toBe(25);
    await settle();
    const entry = await prisma.platformAuditLog.findFirstOrThrow({ where: { action: 'tenant.limit_override' }, orderBy: { created_at: 'desc' } });
    expect(entry).toMatchObject({ outcome: 'success', role: 'platform_finance', organization_id: ctx.organizationId });
  });

  it('replaces an earlier override of the same limit and accepts null (unlimited)', async () => {
    expect((await put(owner, 'providers', validBody({ value: 8 }))).status).toBe(200);
    expect((await put(owner, 'providers', validBody({ value: null }))).status).toBe(200);
    expect(await prisma.tenantLimitOverride.count({ where: { organization_id: ctx.organizationId, limit_key: 'providers' } })).toBe(1);
    const detail = await request(app).get(limitsUrl()).set(platformBearer(owner.token));
    expect(detail.body.data.effective.providers).toBeNull();
  });

  it.each([
    ['a past end', { ends_at: inDays(-1).toISOString() }],
    ['an end beyond two years', { ends_at: inDays(800).toISOString() }],
    ['a missing end', { ends_at: undefined }],
    ['a short reason', { reason: 'no' }],
    ['a negative value', { value: -1 }],
    ['a fractional value', { value: 1.5 }],
    ['a text value', { value: 'many' }],
  ])('refuses %s with 400', async (_label, patch) => {
    expect((await put(finance, 'users', validBody(patch))).status).toBe(400);
  });

  it('refuses an unknown limit with 400', async () => {
    expect((await put(finance, 'patients', validBody())).status).toBe(400);
  });

  it('is for finance and owner only: support and viewer get 403', async () => {
    expect((await put(support, 'users', validBody())).status).toBe(403);
    expect((await put(viewer, 'users', validBody())).status).toBe(403);
  });
});

describe('removing an override', () => {
  it('deletes it with a reason (204) and the plan limit applies again; a second remove is 404', async () => {
    await put(finance, 'users', validBody());
    const del = await request(app).delete(`${limitsUrl()}/users`).set(platformBearer(finance.token)).send({ reason: 'Pilot ended' });
    expect(del.status).toBe(204);
    expect((await request(app).get(limitsUrl()).set(platformBearer(finance.token))).body.data.effective.users).toBe(10);
    expect((await request(app).delete(`${limitsUrl()}/users`).set(platformBearer(finance.token)).send({ reason: 'Pilot ended' })).status).toBe(404);
  });

  it('needs a reason', async () => {
    await put(finance, 'users', validBody());
    expect((await request(app).delete(`${limitsUrl()}/users`).set(platformBearer(finance.token)).send({})).status).toBe(400);
  });
});

describe('overrides ending soon', () => {
  it('lists limit and feature overrides ending within the window, soonest first', async () => {
    await overrideLimit(ctx.organizationId, 'users', 20, inDays(5));
    await overrideLimit(ctx.organizationId, 'branches', 5, inDays(30));
    await prisma.tenantFeatureOverride.create({
      data: { organization_id: ctx.organizationId, key: 'core.plans', enabled: true, reason: 'trial of plans', ends_at: inDays(3), set_by: '00000000-0000-4000-8000-000000000001' },
    });
    const res = await request(app).get(`${PLATFORM_API}/overrides/ending?days=14`).set(platformBearer(viewer.token));
    expect(res.status).toBe(200);
    expect(res.body.data.map((o: { kind: string; key: string }) => `${o.kind}:${o.key}`)).toEqual(['feature:core.plans', 'limit:users']);
    expect(res.body.data[0]).toMatchObject({ organization_id: ctx.organizationId, organization_name: 'Test Clinic', enabled: true });
    expect(res.body.data[1]).toMatchObject({ value: 20 });
  });

  it('defaults to 14 days and rejects a window outside 1–365', async () => {
    await overrideLimit(ctx.organizationId, 'users', 20, inDays(10));
    expect((await request(app).get(`${PLATFORM_API}/overrides/ending`).set(platformBearer(viewer.token))).body.data).toHaveLength(1);
    expect((await request(app).get(`${PLATFORM_API}/overrides/ending?days=0`).set(platformBearer(viewer.token))).status).toBe(400);
  });
});
