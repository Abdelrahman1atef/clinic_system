import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';

/**
 * 027 T065 (defects D-4 and D-5, MVP v1.22 §5 rules 11–13): an organisation's status and plan belong to the platform. A
 * clinic's Owner cannot suspend, cancel or re-plan their own clinic through the clinic API, and cannot create another
 * organisation.
 */
describe('platform-owned organisation fields', () => {
  let ctx: SeededContext;
  let token: string;
  const put = (body: object) => request(app).put(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(token)).send(body);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it.each(['suspended', 'cancelled', 'past_due', 'trialing'])('PUT with status "%s" leaves the status unchanged', async (status) => {
    const res = await put({ name: 'Same Clinic', status });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('active');
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).status).toBe('active');
  });

  it('PUT with plan_id leaves the plan unchanged, while the clinic\'s own fields still change', async () => {
    const res = await put({ plan_id: '00000000-0000-4000-8000-000000000001', phone: '+966500000123' });
    expect(res.status).toBe(200);
    expect(res.body.data.phone).toBe('+966500000123');
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).plan_id).toBe('00000000-0000-4000-8000-0000000000e1');
  });

  it('has no route to create an organisation, and cannot be tricked into changing the slug or type', async () => {
    expect((await request(app).post('/api/v1/organizations').set(bearer(token)).send({ name: 'Another', status: 'active' })).status).toBe(404);
    const before = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    await put({ slug: 'taken-over', type: 'hospital', country: 'AE' });
    const after = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    expect({ slug: after.slug, type: after.type, country: after.country }).toEqual({ slug: before.slug, type: before.type, country: before.country });
  });
});
