import request from 'supertest';
import app from '../../src/app';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext, ADMIN_EMAIL, ADMIN_PASSWORD } from '../setup/auth';

/** 028 (`org.multibranch`, research R2): without the module an organisation keeps one active branch. */
describe('org.multibranch', () => {
  let ctx: SeededContext;
  let token: string;

  const setModule = async (enabled: boolean) => {
    await prisma.tenantFeatureOverride.deleteMany({ where: { organization_id: ctx.organizationId, key: 'org.multibranch' } });
    if (!enabled) {
      await prisma.tenantFeatureOverride.create({
        data: { organization_id: ctx.organizationId, key: 'org.multibranch', enabled: false, reason: 'test', ends_at: new Date(Date.now() + 86_400_000), set_by: '00000000-0000-4000-8000-000000000001' },
      });
    }
    await entitlementService.bust(ctx.organizationId);
  };
  const post = (body: object) => request(app).post('/api/v1/branches').set(bearer(token)).send(body);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app, ADMIN_EMAIL, ADMIN_PASSWORD);
  });
  afterAll(disconnectDb);

  it('allows a second branch while the module is on', async () => {
    const res = await post({ name: 'Second', code: 'SEC', country: 'SA' });
    expect(res.status).toBe(201);
  });

  it('refuses a second active branch when the module is off (403 module_not_entitled)', async () => {
    await setModule(false);
    const res = await post({ name: 'Third', code: 'THI', country: 'SA' });
    expect(res.status).toBe(403);
    // #115: the override switched it off for this clinic; the sentence names that rather than the plan.
    expect(res.body.message).toMatch(/switched off for your clinic/i);
  });

  it('still allows an inactive branch, and refuses reactivating it while the module is off', async () => {
    const created = await post({ name: 'Dormant', code: 'DOR', country: 'SA', status: 'inactive' });
    expect(created.status).toBe(201);
    const reactivate = await request(app).put(`/api/v1/branches/${created.body.data.id}`).set(bearer(token)).send({ status: 'active' });
    expect(reactivate.status).toBe(403);
    await setModule(true);
    const again = await request(app).put(`/api/v1/branches/${created.body.data.id}`).set(bearer(token)).send({ status: 'active' });
    expect(again.status).toBe(200);
  });

  it('an organisation with a single active branch can still edit it while the module is off', async () => {
    await prisma.branch.updateMany({ where: { organization_id: ctx.organizationId, id: { not: ctx.branchId } }, data: { status: 'inactive' } });
    await setModule(false);
    const res = await request(app).put(`/api/v1/branches/${ctx.branchId}`).set(bearer(token)).send({ name: 'Main renamed' });
    expect(res.status).toBe(200);
  });
});
