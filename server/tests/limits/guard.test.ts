import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { png } from '../documents/fixtures';
import { inDays, overrideLimit, useLimits } from './helpers';

/**
 * 028 T044 (FR-018–FR-020, MVP v1.23 §25 P36): the limit guard refuses a creating write at the plan's limit with
 * `error.details { limit, allowed, used, upgrade_hint }`; ten concurrent creations at limit − 1 admit exactly one; lowering
 * a plan below use deactivates nothing; an override applies until it ends. (Support-session requests are not counted — the
 * rule is tested with the support sessions, US8.)
 */
describe('limit guard', () => {
  let ctx: SeededContext;
  let token: string;
  let n = 0;

  const userBody = (patch: Record<string, unknown> = {}) => {
    n += 1;
    return { email: `staff${n}@test.clinic`, password: 'Strong123', first_name: 'Staff', last_name: `Member${n}`, role_ids: [ctx.roles.doctor], branch_id: ctx.branchId, ...patch };
  };
  const createUser = (patch: Record<string, unknown> = {}) => request(app).post('/api/v1/users').set(bearer(token)).send(userBody(patch));
  const createBranch = (patch: Record<string, unknown> = {}) => {
    n += 1;
    return request(app).post('/api/v1/branches').set(bearer(token)).send({ name: `Branch ${n}`, code: `B${n}`, country: 'SA', ...patch });
  };
  const activeUsers = () => prisma.user.count({ where: { organization_id: ctx.organizationId, status: 'active' } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });
  beforeEach(async () => {
    await prisma.tenantLimitOverride.deleteMany({});
    await prisma.user.deleteMany({ where: { organization_id: ctx.organizationId, id: { not: ctx.userId } } });
    await prisma.branch.deleteMany({ where: { organization_id: ctx.organizationId, id: { not: ctx.branchId } } });
  });
  afterAll(disconnectDb);

  describe('users and providers', () => {
    it('refuses the user over the limit with the limit, allowed, used and the upgrade hint', async () => {
      await useLimits(ctx.organizationId, { users: 2 });
      expect((await createUser()).status).toBe(201);
      const res = await createUser();
      expect(res.status).toBe(403);
      expect(res.body.error).toMatchObject({ code: 'plan_limit_reached', limit: 'users', allowed: 2, used: 2 });
      expect(res.body.error).toHaveProperty('upgrade_hint');
      expect(res.body.message).toMatch(/allows 2 for active users and you have 2/);
    });

    it('lets an inactive user be created and refuses reactivating it at the limit', async () => {
      await useLimits(ctx.organizationId, { users: 1 });
      const dormant = await createUser({ status: 'inactive' });
      expect(dormant.status).toBe(201);
      const reactivate = await request(app).put(`/api/v1/users/${dormant.body.data.id}`).set(bearer(token)).send({ status: 'active' });
      expect(reactivate.status).toBe(403);
      expect(reactivate.body.error.limit).toBe('users');
      await useLimits(ctx.organizationId, { users: 2 });
      expect((await request(app).put(`/api/v1/users/${dormant.body.data.id}`).set(bearer(token)).send({ status: 'active' })).status).toBe(200);
    });

    it('counts a provider separately: refuses a new provider and turning provider on', async () => {
      await useLimits(ctx.organizationId, { providers: 1 });
      expect((await createUser({ is_provider: true })).status).toBe(201);
      const second = await createUser({ is_provider: true });
      expect(second.status).toBe(403);
      expect(second.body.error).toMatchObject({ limit: 'providers', allowed: 1, used: 1 });
      const plain = await createUser();
      expect(plain.status).toBe(201);
      const promote = await request(app).put(`/api/v1/users/${plain.body.data.id}`).set(bearer(token)).send({ is_provider: true });
      expect(promote.status).toBe(403);
    });

    it('admits exactly one of ten concurrent creations at limit − 1', async () => {
      await useLimits(ctx.organizationId, { users: 2 });
      const results = await Promise.all(Array.from({ length: 10 }, () => createUser()));
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 403)).toHaveLength(9);
      expect(await activeUsers()).toBe(2);
    });

    it('lowering a plan below use deactivates nobody and only refuses the next creation', async () => {
      await useLimits(ctx.organizationId, { users: 5 });
      for (let i = 0; i < 3; i += 1) expect((await createUser()).status).toBe(201);
      expect(await activeUsers()).toBe(4);
      await useLimits(ctx.organizationId, { users: 2 });
      expect(await activeUsers()).toBe(4);
      expect((await createUser()).status).toBe(403);
      // Editing an existing user is never counted.
      const someone = await prisma.user.findFirstOrThrow({ where: { organization_id: ctx.organizationId, id: { not: ctx.userId } } });
      expect((await request(app).put(`/api/v1/users/${someone.id}`).set(bearer(token)).send({ first_name: 'Renamed' })).status).toBe(200);
    });

    it('applies a live override and falls back to the plan once it ends', async () => {
      await useLimits(ctx.organizationId, { users: 1 });
      expect((await createUser()).status).toBe(403);
      await overrideLimit(ctx.organizationId, 'users', 3, inDays(7));
      expect((await createUser()).status).toBe(201);
      expect((await createUser()).status).toBe(201);
      expect((await createUser()).status).toBe(403);
      await overrideLimit(ctx.organizationId, 'users', 50, new Date(Date.now() - 1000));
      expect((await createUser()).status).toBe(403);
      await overrideLimit(ctx.organizationId, 'users', null, inDays(1));
      expect((await createUser()).status).toBe(201);
    });
  });

  describe('branches', () => {
    it('refuses a branch over the limit and the reactivation of one', async () => {
      await useLimits(ctx.organizationId, { branches: 2 });
      expect((await createBranch()).status).toBe(201);
      const refused = await createBranch();
      expect(refused.status).toBe(403);
      expect(refused.body.error).toMatchObject({ limit: 'branches', allowed: 2, used: 2 });
      const dormant = await createBranch({ status: 'inactive' });
      expect(dormant.status).toBe(201);
      expect((await request(app).put(`/api/v1/branches/${dormant.body.data.id}`).set(bearer(token)).send({ status: 'active' })).status).toBe(403);
    });
  });

  describe('storage', () => {
    it('refuses a logo and an avatar that would pass the limit, counting a replaced file only once', async () => {
      const size = png().length;
      await useLimits(ctx.organizationId, { storage_bytes: size * 2 + 1 });
      const logo = () => request(app).post(`/api/v1/organizations/${ctx.organizationId}/logo`).set(bearer(token)).attach('file', png(), 'logo.png');
      const avatar = (userId: string) => request(app).post(`/api/v1/users/${userId}/avatar`).set(bearer(token)).attach('file', png(), 'me.png');
      expect((await logo()).status).toBe(200);
      expect((await avatar(ctx.userId)).status).toBe(200);
      // A replacement adds only the difference (nothing here), so it still fits.
      expect((await logo()).status).toBe(200);
      const other = await createUser();
      const refused = await avatar(other.body.data.id);
      expect(refused.status).toBe(403);
      expect(refused.body.error).toMatchObject({ limit: 'storage_bytes', allowed: size * 2 + 1, used: size * 2 });
      expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).logo_bytes).toBe(size);
    });
  });
});
