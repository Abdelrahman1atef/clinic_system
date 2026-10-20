import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, ADMIN_EMAIL, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { bustStatus, canRunJobs, canSignIn, canWrite } from '../../src/shared/tenant-status';
import { organizationsForJob } from '../../src/shared/jobs';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';

/** 034 (T006; MVP v1.30 §25 L10): nothing reaches a deleted organisation — no sign-in, no request, no job. */
let ctx: SeededContext;
let ownerToken: string;

beforeAll(async () => {
  setLimitOverride('signin', 10_000);
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  ownerToken = await loginAs(app);
  await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'deleted', deleted_at: new Date() } });
  await bustStatus(ctx.organizationId);
});
afterAll(async () => {
  setLimitOverride('signin', undefined);
  await disconnectDb();
});

describe('a deleted organisation', () => {
  it('is refused by the pure rules', () => {
    expect(canSignIn('deleted', true)).toBe(false);
    expect(canSignIn('deleted', false)).toBe(false);
    expect(canWrite('deleted')).toBe(false);
    expect(canRunJobs('deleted')).toBe(false);
  });

  it('lets nobody sign in, not even the Owner', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).toContain('deleted');
  });

  it('refuses a token issued before the deletion, on reads too', async () => {
    const res = await request(app).get('/api/v1/patients').set(bearer(ownerToken));
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({ code: 'organization_deleted' });
  });

  it('is never listed for a job', async () => {
    const ids = (await organizationsForJob({ select: { id: true } })).map((o) => o.id);
    expect(ids).not.toContain(ctx.organizationId);
  });
});
