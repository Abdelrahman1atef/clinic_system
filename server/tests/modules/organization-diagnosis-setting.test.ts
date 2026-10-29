import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';

/**
 * 051 (MVP v1.49 §5, §9 rule 26; spec FR-018): `services_need_diagnosis` is an organisation setting, off by default,
 * changed by the Owner only (Organization Write) and audited as an organisation update.
 */
describe('organization: services need a diagnosis (051)', () => {
  let ctx: SeededContext;
  let ownerToken: string;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('is off by default', async () => {
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    expect(org.services_need_diagnosis).toBe(false);
    const res = await request(app).get(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(ownerToken));
    expect(res.body.data.services_need_diagnosis).toBe(false);
  });

  it('lets the Owner turn it on, audited as an organisation update', async () => {
    const res = await request(app)
      .put(`/api/v1/organizations/${ctx.organizationId}`)
      .set(bearer(ownerToken))
      .send({ services_need_diagnosis: true });
    expect(res.status).toBe(200);
    expect(res.body.data.services_need_diagnosis).toBe(true);

    const audited = await waitForAudit({ entity_type: 'organization', entity_id: ctx.organizationId, action: 'update' });
    expect((audited.changes as Record<string, unknown>).services_need_diagnosis).toEqual({ before: false, after: true });
  });

  it('refuses a non-Owner (the Admin) with 403', async () => {
    const { token } = await createUserWithRoles(app, ctx, ['admin']);
    const res = await request(app)
      .put(`/api/v1/organizations/${ctx.organizationId}`)
      .set(bearer(token))
      .send({ services_need_diagnosis: false });
    expect(res.status).toBe(403);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).services_need_diagnosis).toBe(true);
  });

  it('rejects a non-boolean value with 400', async () => {
    const res = await request(app)
      .put(`/api/v1/organizations/${ctx.organizationId}`)
      .set(bearer(ownerToken))
      .send({ services_need_diagnosis: 'sometimes' });
    expect(res.status).toBe(400);
    expect((res.body.error as { field: string }[]).map((e) => e.field)).toEqual(['services_need_diagnosis']);
  });
});
