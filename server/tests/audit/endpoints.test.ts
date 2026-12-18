import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { msg } from '../setup/i18n';

/** Spec §17 endpoints (US2) — read-only, Owner/Admin, org-scoped, filterable, paginated. */
describe('audit log endpoints', () => {
  let ctx: SeededContext;
  let token: string;
  let otherUserId: string;
  const patientId = '11111111-1111-4111-8111-111111111111';

  const seedEntry = (data: Partial<Parameters<typeof prisma.auditLog.create>[0]['data']> & { created_at?: Date }) =>
    prisma.auditLog.create({
      data: {
        organization_id: ctx.organizationId,
        branch_id: ctx.branchId,
        user_id: ctx.userId,
        action: 'update',
        entity_type: 'patient',
        entity_id: patientId,
        description: 'seeded',
        ...data,
      } as Parameters<typeof prisma.auditLog.create>[0]['data'],
    });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const other = await createUserWithRoles(app, ctx, ['doctor']);
    otherUserId = other.userId;

    // Deterministic rows written directly (the middleware path is covered by middleware.test.ts).
    const day = 24 * 60 * 60 * 1000;
    await seedEntry({ action: 'create', created_at: new Date(Date.now() - 5 * day), changes: { first_name: { before: 'A', after: 'B' } } });
    await seedEntry({ action: 'update', created_at: new Date(Date.now() - 3 * day) });
    await seedEntry({ action: 'read', created_at: new Date(Date.now() - 2 * day) });
    await seedEntry({ action: 'update', entity_type: 'user', entity_id: otherUserId, user_id: otherUserId, created_at: new Date(Date.now() - 1 * day) });
    // Another organisation's entry must never leak.
    const foreignOrg = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Elsewhere' } });
    const foreignBranch = await prisma.branch.create({ data: { organization_id: foreignOrg.id, name: 'F', code: 'F' } });
    const foreignUser = await prisma.user.create({
      data: { organization_id: foreignOrg.id, branch_id: foreignBranch.id, email: 'f@elsewhere.clinic', password_hash: 'x', first_name: 'F', last_name: 'U' },
    });
    await prisma.auditLog.create({
      data: { organization_id: foreignOrg.id, user_id: foreignUser.id, action: 'update', entity_type: 'patient', entity_id: patientId, description: 'foreign' },
    });
  });
  afterAll(disconnectDb);

  it('lists entries newest first with the actor embedded, totals and meta', async () => {
    const res = await request(app).get('/api/v1/audit-logs').set(bearer(token));
    expect(res.status).toBe(200);
    const { items, total, skip, take, meta } = res.body.data;
    expect(total).toBeGreaterThanOrEqual(4);
    expect(skip).toBe(0);
    expect(take).toBe(20);
    expect(items.every((i: { organization_id: string }) => i.organization_id === ctx.organizationId)).toBe(true);
    expect(items[0].user).toMatchObject({ id: expect.any(String), first_name: expect.any(String), email: expect.any(String) });
    for (let i = 1; i < items.length; i++) expect(new Date(items[i - 1].created_at) >= new Date(items[i].created_at)).toBe(true);
    expect(meta.entity_types).toEqual(expect.arrayContaining(['patient', 'user', 'role']));
    expect(meta.actions).toEqual(expect.arrayContaining(['create', 'update', 'login']));
  });

  it('filters by entity type, action, user and date range and paginates', async () => {
    const byAction = await request(app).get('/api/v1/audit-logs?entity_type=patient&action=read').set(bearer(token));
    expect(byAction.body.data.items.map((i: { action: string }) => i.action)).toEqual(['read']);

    const byUser = await request(app).get(`/api/v1/audit-logs?user_id=${otherUserId}`).set(bearer(token));
    expect(byUser.body.data.items.every((i: { user_id: string }) => i.user_id === otherUserId)).toBe(true);
    expect(byUser.body.data.items.length).toBeGreaterThanOrEqual(1);

    const from = new Date(Date.now() - 3.5 * 24 * 3600 * 1000).toISOString();
    const to = new Date(Date.now() - 1.5 * 24 * 3600 * 1000).toISOString();
    const byDate = await request(app).get(`/api/v1/audit-logs?from=${from}&to=${to}&entity_type=patient`).set(bearer(token));
    expect(byDate.body.data.items.map((i: { action: string }) => i.action).sort()).toEqual(['read', 'update']);

    const paged = await request(app).get('/api/v1/audit-logs?take=2&skip=1').set(bearer(token));
    expect(paged.body.data.items).toHaveLength(2);
    expect(paged.body.data.take).toBe(2);
    expect(paged.body.data.skip).toBe(1);
  });

  it('validates filters', async () => {
    const res = await request(app).get('/api/v1/audit-logs?action=explode&take=500&from=yesterday').set(bearer(token));
    expect(res.status).toBe(400);
    expect((res.body.error as { field: string }[]).map((e) => e.field).sort()).toEqual(['action', 'from', 'take']);
  });

  it('lists the history of one entity and of one user', async () => {
    const entity = await request(app).get(`/api/v1/audit-logs/entity/patient/${patientId}`).set(bearer(token));
    expect(entity.status).toBe(200);
    expect(entity.body.data.items.every((i: { entity_id: string; organization_id: string }) => i.entity_id === patientId && i.organization_id === ctx.organizationId)).toBe(true);
    expect(entity.body.data.total).toBe(3); // the foreign organisation's row is excluded

    const user = await request(app).get(`/api/v1/audit-logs/user/${otherUserId}`).set(bearer(token));
    expect(user.body.data.items.every((i: { user_id: string }) => i.user_id === otherUserId)).toBe(true);

    const bad = await request(app).get('/api/v1/audit-logs/entity/Patient!/not-a-uuid').set(bearer(token));
    expect(bad.status).toBe(400);
  });

  it('is Owner/Admin only', async () => {
    const admin = await createUserWithRoles(app, ctx, ['admin']);
    expect((await request(app).get('/api/v1/audit-logs').set(bearer(admin.token))).status).toBe(200);
    for (const slug of ['doctor', 'assistant', 'receptionist', 'accountant'] as const) {
      const user = await createUserWithRoles(app, ctx, [slug]);
      const res = await request(app).get('/api/v1/audit-logs').set(bearer(user.token));
      expect(res.status).toBe(403);
      expect(res.body.message).toBe(msg('errors.forbidden'));
    }
  });

  it('exposes no write routes', async () => {
    const entry = await prisma.auditLog.findFirst({ where: { organization_id: ctx.organizationId } });
    for (const method of ['put', 'patch', 'delete'] as const) {
      const res = await request(app)[method](`/api/v1/audit-logs/${entry!.id}`).set(bearer(token)).send({});
      expect(res.status).toBe(404);
    }
    expect((await request(app).post('/api/v1/audit-logs').set(bearer(token)).send({})).status).toBe(404);
  });
});
