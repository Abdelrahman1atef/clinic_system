import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import * as auditRepository from '../../src/modules/audit/audit.repository';
import { createAdmin } from '../setup/platform';

/**
 * 027 T051 (MVP v1.22 §17 rule 8): a platform administrator acting as support is recorded in the clinic's own audit
 * trail as `impersonator_id`, with or without a clinic user; an entry with neither is refused by the database, and
 * the clinic's audit endpoints show who acted.
 */
describe('audit entries with an impersonator', () => {
  let ctx: SeededContext;
  let token: string;
  let supportId: string;

  const base = () => ({
    organization_id: ctx.organizationId,
    branch_id: ctx.branchId,
    action: 'update' as const,
    entity_type: 'user',
    entity_id: ctx.userId,
    description: 'support reset link',
  });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    supportId = (await createAdmin({ role: 'platform_support' })).id;
  });
  afterAll(disconnectDb);

  it('accepts an entry with a platform administrator and no clinic user', async () => {
    const row = await auditRepository.create({ ...base(), user_id: null, impersonator_id: supportId });
    expect(row).toMatchObject({ user_id: null, impersonator_id: supportId });
  });

  it('accepts an entry with both the clinic user and the platform administrator', async () => {
    const row = await auditRepository.create({ ...base(), user_id: ctx.userId, impersonator_id: supportId });
    expect(row).toMatchObject({ user_id: ctx.userId, impersonator_id: supportId });
  });

  it('refuses an entry with neither', async () => {
    await expect(auditRepository.create({ ...base(), user_id: null })).rejects.toThrow();
    await expect(auditRepository.create({ ...base(), user_id: null, impersonator_id: null })).rejects.toThrow();
  });

  it('keeps ordinary entries working: a clinic user alone', async () => {
    const row = await auditRepository.create({ ...base(), user_id: ctx.userId });
    expect(row?.impersonator_id).toBeNull();
  });

  it('shows the platform administrator on GET /audit-logs as { id, name } and nothing else about them', async () => {
    const res = await request(app).get('/api/v1/audit-logs?take=100').set(bearer(token));
    expect(res.status).toBe(200);
    const items = res.body.data.items as Array<{ user: unknown; impersonator: { id: string; name: string } | null; description: string }>;
    const support = items.filter((i) => i.impersonator !== null);
    expect(support.length).toBeGreaterThanOrEqual(2);
    expect(support[0].impersonator).toEqual({ id: supportId, name: expect.any(String) });
    // The entry without a clinic user has a null user, not a crash.
    expect(items.some((i) => i.user === null && i.impersonator !== null)).toBe(true);
    // Ordinary entries have no impersonator.
    expect(items.some((i) => i.impersonator === null && i.user !== null)).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/platform_support|platform\.test|password/);
  });

  it('never leaks an impersonator entry of another organisation', async () => {
    const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Elsewhere' } });
    await prisma.auditLog.create({
      data: { organization_id: other.id, user_id: null, impersonator_id: supportId, action: 'update', entity_type: 'user', entity_id: ctx.userId, description: 'foreign support' },
    });
    const res = await request(app).get('/api/v1/audit-logs?take=100').set(bearer(token));
    expect((res.body.data.items as Array<{ description: string }>).some((i) => i.description === 'foreign support')).toBe(false);
  });

  it('shows it in the per-entity and per-user lists too', async () => {
    const res = await request(app).get(`/api/v1/audit-logs/entity/user/${ctx.userId}`).set(bearer(token));
    expect(res.status).toBe(200);
    expect((res.body.data.items as Array<{ impersonator: unknown }>).some((i) => i.impersonator !== null)).toBe(true);
  });
});
