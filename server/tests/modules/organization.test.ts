import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { createOrganization } from '../../src/modules/organization/organization.service';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { msg, msgWith, field } from '../setup/i18n';

describe('organization module (FR-010, FR-011, contracts/endpoints.md)', () => {
  let ctx: SeededContext;
  let token: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  // 027 (MVP v1.22 §5 rules 11–13, defect D-4/D-5): creating an organisation is a platform action — a clinic's Owner can
  // no longer do it, and cannot change the platform-owned status or plan of their own.
  it('has no clinic-side organisation creation: an Owner gets 404, anonymous gets 401', async () => {
    expect((await request(app).post('/api/v1/organizations').set(bearer(token)).send({ name: 'Second Clinic' })).status).toBe(404);
    expect((await request(app).post('/api/v1/organizations').send({ name: 'X' })).status).toBe(401);
  });

  it('born from the service with the six system roles (spec §6 rule 1)', async () => {
    const created = await createOrganization({ name: 'Second Clinic', currency: 'SAR', country: 'SA' });
    const roles = await prisma.role.findMany({ where: { organization_id: created.id }, select: { slug: true, is_system: true } });
    expect(roles.map((r) => r.slug).sort()).toEqual(['accountant', 'admin', 'assistant', 'doctor', 'owner', 'receptionist']);
    expect(roles.every((r) => r.is_system)).toBe(true);
  });

  it('ignores status and plan_id in an update: the platform owns them', async () => {
    const res = await request(app)
      .put(`/api/v1/organizations/${ctx.organizationId}`)
      .set(bearer(token))
      .send({ name: 'Renamed Clinic', status: 'suspended', plan_id: '00000000-0000-4000-8000-000000000001' });
    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Renamed Clinic');
    const stored = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    expect(stored.status).toBe('active');
    expect(stored.plan_id).toBe('00000000-0000-4000-8000-0000000000e1');
  });

  it('hides other organisations (tenant isolation)', async () => {
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other' } });
    const res = await request(app).get(`/api/v1/organizations/${other.id}`).set(bearer(token));
    expect(res.status).toBe(404);
  });

  it('returns the organisation', async () => {
    const res = await request(app).get(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('success');
    expect(res.body.data.id).toBe(ctx.organizationId);
    expect(res.body.data.status).toBe('active');
  });

  it('validates the id parameter', async () => {
    const res = await request(app).get('/api/v1/organizations/not-a-uuid').set(bearer(token));
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual([{ field: 'id', message: msgWith('validation.invalid_uuid', { field: field('id') }) }]);
  });

  it('returns 404 for an unknown organisation', async () => {
    const res = await request(app).get('/api/v1/organizations/00000000-0000-4000-8000-000000000000').set(bearer(token));
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ status: 'error', message: msg('errors.organization_not_found') });
  });

  it('updates allow-listed fields only and ignores unknown ones', async () => {
    const res = await request(app)
      .put(`/api/v1/organizations/${ctx.organizationId}`)
      .set(bearer(token))
      .send({ name: 'Renamed Clinic', currency: 'USD', created_at: '2000-01-01T00:00:00.000Z', hacker: true });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(msg('messages.organization_updated'));
    expect(res.body.data.name).toBe('Renamed Clinic');
    expect(res.body.data.currency).toBe('USD');
    expect(res.body.data.created_at).not.toBe('2000-01-01T00:00:00.000Z');
  });

  it('saves the clinic licence number and returns it on the next read', async () => {
    const updated = await request(app)
      .put(`/api/v1/organizations/${ctx.organizationId}`)
      .set(bearer(token))
      .send({ name: 'Clinic', license_number: 'CLINIC-LIC-123' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.license_number).toBe('CLINIC-LIC-123');

    const loaded = await request(app).get(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(token));
    expect(loaded.status).toBe(200);
    expect(loaded.body.data.license_number).toBe('CLINIC-LIC-123');
  });

  it('#1196: a cleared licence and tax number are NULL, not empty strings', async () => {
    // The same rule the branch's own fields take (#1196): "cleared it" and "never set it" are one state, so the printed fallback cannot be lied to by
    // an empty string. Pinned here deliberately, because this endpoint's behaviour changed with the branch's.
    const set = await request(app)
      .put(`/api/v1/organizations/${ctx.organizationId}`)
      .set(bearer(token))
      .send({ license_number: 'CLINIC-LIC-9', tax_id: '3009' });
    expect(set.status).toBe(200);

    const cleared = await request(app)
      .put(`/api/v1/organizations/${ctx.organizationId}`)
      .set(bearer(token))
      .send({ license_number: '', tax_id: '   ' });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.license_number).toBeNull();
    expect(cleared.body.data.tax_id).toBeNull();
  });
});
