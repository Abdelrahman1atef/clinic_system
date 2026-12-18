import fs from 'fs';
import path from 'path';
import request from 'supertest';
import app from '../../src/app';
import * as organizationService from '../../src/modules/organization/organization.service';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';

/**
 * 051 (MVP v1.49 §5, §9 rule 26; spec FR-018): `services_need_diagnosis` is an organisation setting, changed by the Owner only
 * (Organization Write) and audited as an organisation update. v1.53 (owner 2026-10-30): on for new clinics, switched on once for
 * the clinics that existed.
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

  it('is off on a clinic row made without the new-clinic defaults (the test clinic)', async () => {
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    expect(org.services_need_diagnosis).toBe(false);
    const res = await request(app).get(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(ownerToken));
    expect(res.body.data.services_need_diagnosis).toBe(false);
  });

  // Owner decision 2026-10-30 (MVP v1.53 §5): no service without a diagnosis first — every new clinic starts with the setting on.
  it('is on for a clinic created from v1.53 on', async () => {
    const made = await organizationService.createOrganization({ name: 'Diagnosis First Clinic', timezone: 'Asia/Riyadh', currency: 'SAR', country: 'SA' });
    expect(made.services_need_diagnosis).toBe(true);
  });

  it("the migration switches every existing clinic on once; the rollback sets them back", async () => {
    const older = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Older Clinic', email: 'older-dx@test.clinic', phone: '+966500005298' } });
    expect(older.services_need_diagnosis).toBe(false);
    const dir = path.join(__dirname, '../../prisma');
    const folder = fs.readdirSync(path.join(dir, 'migrations')).find((f) => f.endsWith('_services_need_diagnosis_on'));
    if (!folder) throw new Error('services_need_diagnosis_on migration not found');
    await prisma.$executeRawUnsafe(fs.readFileSync(path.join(dir, 'migrations', folder, 'migration.sql'), 'utf8'));
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: older.id } })).services_need_diagnosis).toBe(true);
    await prisma.$executeRawUnsafe(fs.readFileSync(path.join(dir, 'rollback', `${folder}.sql`), 'utf8'));
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: older.id } })).services_need_diagnosis).toBe(false);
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
