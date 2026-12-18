import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import { ESSENTIAL_MODULE_KEYS, FEATURE_KEYS } from '../../src/config/modules';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';

/**
 * 028 T055 (FR-024–FR-025, §25 P44): global off / on, a scheduled start, a per-clinic override until `ends_at` (which
 * beats the global state, so a feature can be piloted for one clinic), essential modules refused (422), audit entries
 * with before / after, and the entitlement version bump.
 */
const FLAG = 'dental.perio.3d';
const ADMIN_ID = '00000000-0000-4000-8000-000000000001';
const day = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * day);

let ctx: SeededContext;
let otherOrganizationId: string;
let owner: PlatformSessionInfo;
let support: PlatformSessionInfo;
let viewer: PlatformSessionInfo;

const sessionFor = async (role: 'platform_owner' | 'platform_support' | 'platform_viewer') => {
  const session = await platformSignIn(app, await createAdmin({ role }));
  await stepUp(app, session);
  return session;
};

const putFlag = (session: PlatformSessionInfo, key: string, body: Record<string, unknown>) =>
  request(app).put(`${PLATFORM_API}/feature-flags/${key}`).set(platformBearer(session.token)).send(body);
const overrideUrl = (organizationId: string, key: string) => `${PLATFORM_API}/tenants/${organizationId}/features/${key}`;
const putOverride = (session: PlatformSessionInfo, organizationId: string, key: string, body: Record<string, unknown>) =>
  request(app).put(overrideUrl(organizationId, key)).set(platformBearer(session.token)).send(body);
const has = (organizationId: string, key = FLAG) => entitlementService.hasFeature(organizationId, key);

const withEveryFeature = async (organizationId: string) => {
  const code = `flags_${organizationId.slice(0, 8)}`;
  const plan =
    (await prisma.plan.findFirst({ where: { code } })) ??
    (await prisma.plan.create({ data: { code, name: 'All', name_ar: 'الكل', module_keys: [...FEATURE_KEYS] } }));
  await prisma.organization.update({ where: { id: organizationId }, data: { plan_id: plan.id } });
  await entitlementService.bust(organizationId);
};

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Other clinic', email: 'other@flags.test', phone: '+966500000002' } });
  otherOrganizationId = other.id;
  [owner, support, viewer] = [await sessionFor('platform_owner'), await sessionFor('platform_support'), await sessionFor('platform_viewer')];
});
beforeEach(async () => {
  await prisma.tenantFeatureOverride.deleteMany({});
  for (const key of FEATURE_KEYS.filter((k) => !ESSENTIAL_MODULE_KEYS.includes(k))) {
    await prisma.featureFlag.upsert({ where: { key }, create: { key, default_enabled: true }, update: { default_enabled: true, starts_at: null } });
  }
  await withEveryFeature(ctx.organizationId);
  await withEveryFeature(otherOrganizationId);
  await entitlementService.bustAll();
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('the global switch', () => {
  it('lists every flag with its live override count (any role that reads plans)', async () => {
    await prisma.tenantFeatureOverride.create({ data: { organization_id: ctx.organizationId, key: FLAG, enabled: false, reason: 'x', ends_at: inDays(2), set_by: ADMIN_ID } });
    await prisma.tenantFeatureOverride.create({ data: { organization_id: otherOrganizationId, key: FLAG, enabled: false, reason: 'x', ends_at: inDays(-1), set_by: ADMIN_ID } });
    const res = await request(app).get(`${PLATFORM_API}/feature-flags`).set(platformBearer(viewer.token));
    expect(res.status).toBe(200);
    const flag = res.body.data.find((f: { key: string }) => f.key === FLAG);
    expect(flag).toMatchObject({ key: FLAG, default_enabled: true, starts_at: null, overrides: 1 });
    expect(res.body.data.map((f: { key: string }) => f.key)).toEqual(expect.arrayContaining(['core.reports', 'dental.perio', 'core.communication.automations.basic']));
  });

  it('turning it off removes the feature in every clinic, turning it on restores it', async () => {
    expect(await has(ctx.organizationId)).toBe(true);
    const off = await putFlag(owner, FLAG, { default_enabled: false, reason: 'Emergency stop' });
    expect(off.status).toBe(200);
    expect(off.body.data).toMatchObject({ key: FLAG, default_enabled: false });
    expect(await has(ctx.organizationId)).toBe(false);
    expect(await has(otherOrganizationId)).toBe(false);
    expect((await putFlag(owner, FLAG, { default_enabled: true, reason: 'Fixed' })).status).toBe(200);
    expect(await has(ctx.organizationId)).toBe(true);
    expect(await has(otherOrganizationId)).toBe(true);
  });

  it('a scheduled start keeps the feature off until it passes', async () => {
    const future = inDays(3).toISOString();
    expect((await putFlag(owner, FLAG, { default_enabled: true, starts_at: future, reason: 'Launch on Friday' })).status).toBe(200);
    expect(await has(ctx.organizationId)).toBe(false);
    await prisma.featureFlag.update({ where: { key: FLAG }, data: { starts_at: new Date(Date.now() - 1000) } });
    await entitlementService.bustAll();
    expect(await has(ctx.organizationId)).toBe(true);
  });

  it('works on module keys too (a global off hides the module)', async () => {
    expect(await entitlementService.hasModule(ctx.organizationId, 'core.reports')).toBe(true);
    expect((await putFlag(owner, 'core.reports', { default_enabled: false, reason: 'Maintenance' })).status).toBe(200);
    expect(await entitlementService.hasModule(ctx.organizationId, 'core.reports')).toBe(false);
  });

  it('refuses an essential module (422) and an unknown key (400)', async () => {
    const essential = await putFlag(owner, 'core.patients', { default_enabled: false, reason: 'Nope' });
    expect(essential.status).toBe(422);
    expect(essential.body.message).toBeTruthy();
    expect((await putFlag(owner, 'no.such.key', { default_enabled: false, reason: 'Nope' })).status).toBe(400);
  });

  it('needs a reason and a boolean state', async () => {
    expect((await putFlag(owner, FLAG, { default_enabled: false })).status).toBe(400);
    expect((await putFlag(owner, FLAG, { default_enabled: 'no', reason: 'Because' })).status).toBe(400);
  });

  it('bumps the entitlement version so every clinic re-resolves', async () => {
    const before = Number((await redis.get('entitlements:v')) ?? 0);
    await putFlag(owner, FLAG, { default_enabled: false, reason: 'Version check' });
    expect(Number(await redis.get('entitlements:v'))).toBe(before + 1);
  });

  it('records the audit entry with the reason and the before / after state', async () => {
    await putFlag(owner, FLAG, { default_enabled: false, reason: 'Audit me' });
    await settle();
    const entry = await prisma.platformAuditLog.findFirstOrThrow({ where: { action: 'flag.update' }, orderBy: { created_at: 'desc' } });
    expect(entry).toMatchObject({ outcome: 'success', role: 'platform_owner', reason: 'Audit me' });
    expect(entry.changes).toMatchObject({ before: { default_enabled: true, starts_at: null }, after: { default_enabled: false, starts_at: null } });
  });

  it('is for platform owners only: support and viewer get 403', async () => {
    expect((await putFlag(support, FLAG, { default_enabled: false, reason: 'No' })).status).toBe(403);
    expect((await putFlag(viewer, FLAG, { default_enabled: false, reason: 'No' })).status).toBe(403);
  });
});

describe('a clinic override', () => {
  const body = (patch: Record<string, unknown> = {}) => ({ enabled: true, reason: 'Pilot for clinic A', ends_at: inDays(4).toISOString(), ...patch });

  it('turns the feature on for one clinic while it is off for everyone', async () => {
    await putFlag(owner, FLAG, { default_enabled: false, reason: 'Switch off for all' });
    expect((await putOverride(owner, ctx.organizationId, FLAG, body())).status).toBe(200);
    expect(await has(ctx.organizationId)).toBe(true);
    expect(await has(otherOrganizationId)).toBe(false);
  });

  it('turns it off for one clinic while it is on for everyone', async () => {
    expect((await putOverride(owner, ctx.organizationId, FLAG, body({ enabled: false }))).status).toBe(200);
    expect(await has(ctx.organizationId)).toBe(false);
    expect(await has(otherOrganizationId)).toBe(true);
  });

  it('stops by itself at ends_at, with no job', async () => {
    await putFlag(owner, FLAG, { default_enabled: false, reason: 'Off' });
    await prisma.tenantFeatureOverride.create({ data: { organization_id: ctx.organizationId, key: FLAG, enabled: true, reason: 'Expired', ends_at: inDays(-1), set_by: ADMIN_ID } });
    await entitlementService.bust(ctx.organizationId);
    expect(await has(ctx.organizationId)).toBe(false);
  });

  it('replaces an earlier override of the same key (one row) and the answer shows it', async () => {
    await putOverride(owner, ctx.organizationId, FLAG, body({ enabled: false }));
    const res = await putOverride(owner, ctx.organizationId, FLAG, body());
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ key: FLAG, enabled: true, reason: 'Pilot for clinic A' });
    expect(await prisma.tenantFeatureOverride.count({ where: { organization_id: ctx.organizationId, key: FLAG } })).toBe(1);
    const features = await request(app).get(`${PLATFORM_API}/tenants/${ctx.organizationId}/features`).set(platformBearer(viewer.token));
    expect(features.body.data.find((f: { key: string }) => f.key === FLAG).sources).toMatchObject({ override: 'on' });
  });

  it('refuses an essential module (422) and an unknown key (400)', async () => {
    expect((await putOverride(owner, ctx.organizationId, 'core.admin', body({ enabled: false }))).status).toBe(422);
    expect((await putOverride(owner, ctx.organizationId, 'no.such.key', body())).status).toBe(400);
  });

  it('answers 404 for a clinic that does not exist', async () => {
    expect((await putOverride(owner, '6f1d2c3b-0000-4000-8000-000000000000', FLAG, body())).status).toBe(404);
  });

  it('needs a reason and an end date in the future (within two years)', async () => {
    expect((await putOverride(owner, ctx.organizationId, FLAG, body({ reason: '' }))).status).toBe(400);
    expect((await putOverride(owner, ctx.organizationId, FLAG, body({ ends_at: undefined }))).status).toBe(400);
    expect((await putOverride(owner, ctx.organizationId, FLAG, body({ ends_at: inDays(-1).toISOString() }))).status).toBe(400);
    expect((await putOverride(owner, ctx.organizationId, FLAG, body({ ends_at: inDays(900).toISOString() }))).status).toBe(400);
  });

  it('removing it (204) restores the global state; a second remove is 404', async () => {
    await putOverride(owner, ctx.organizationId, FLAG, body({ enabled: false }));
    expect(await has(ctx.organizationId)).toBe(false);
    const del = await request(app).delete(overrideUrl(ctx.organizationId, FLAG)).set(platformBearer(owner.token)).send({ reason: 'Pilot over' });
    expect(del.status).toBe(204);
    expect(await has(ctx.organizationId)).toBe(true);
    expect((await request(app).delete(overrideUrl(ctx.organizationId, FLAG)).set(platformBearer(owner.token)).send({ reason: 'Pilot over' })).status).toBe(404);
  });

  it('records set and remove with the reason and before / after', async () => {
    const since = new Date();
    await putOverride(owner, ctx.organizationId, FLAG, body({ enabled: false }));
    await putOverride(owner, ctx.organizationId, FLAG, body());
    await request(app).delete(overrideUrl(ctx.organizationId, FLAG)).set(platformBearer(owner.token)).send({ reason: 'Pilot over' });
    await settle();
    const set = await prisma.platformAuditLog.findMany({ where: { action: 'tenant.feature_override', organization_id: ctx.organizationId, created_at: { gte: since } }, orderBy: { created_at: 'asc' } });
    expect(set).toHaveLength(2);
    expect(set[0]?.changes).toMatchObject({ before: null, after: { enabled: false } });
    expect(set[1]?.changes).toMatchObject({ before: { enabled: false }, after: { enabled: true } });
    const removed = await prisma.platformAuditLog.findFirstOrThrow({ where: { action: 'tenant.feature_override_remove', created_at: { gte: since } } });
    expect(removed).toMatchObject({ reason: 'Pilot over', organization_id: ctx.organizationId });
    expect(removed.changes).toMatchObject({ before: { enabled: true }, after: null });
  });

  it('is for platform owners only: support and viewer get 403', async () => {
    expect((await putOverride(support, ctx.organizationId, FLAG, body())).status).toBe(403);
    expect((await putOverride(viewer, ctx.organizationId, FLAG, body())).status).toBe(403);
    expect((await request(app).delete(overrideUrl(ctx.organizationId, FLAG)).set(platformBearer(support.token)).send({ reason: 'No' })).status).toBe(403);
  });

  it('clears that clinic\'s cached resolution at once', async () => {
    expect(await has(ctx.organizationId)).toBe(true);
    await putOverride(owner, ctx.organizationId, FLAG, body({ enabled: false }));
    expect(await has(ctx.organizationId)).toBe(false);
  });
});
