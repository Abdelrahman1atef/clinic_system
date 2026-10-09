import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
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

  it('refuses anonymous organisation creation with 401', async () => {
    const res = await request(app).post('/api/v1/organizations').send({ name: 'X' });
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ status: 'error', message: msg('errors.unauthorized') });
  });

  it('lets an owner create an organisation, born with the six system roles (spec §6 rule 1)', async () => {
    const res = await request(app).post('/api/v1/organizations').set(bearer(token)).send({ name: 'Second Clinic' });
    expect(res.status).toBe(201);
    expect(res.body.message).toBe(msg('messages.organization_created'));
    const roles = await prisma.role.findMany({ where: { organization_id: res.body.data.id }, select: { slug: true, is_system: true } });
    expect(roles.map((r) => r.slug).sort()).toEqual(['accountant', 'admin', 'assistant', 'doctor', 'owner', 'receptionist']);
    expect(roles.every((r) => r.is_system)).toBe(true);
  });

  it('validates organisation creation', async () => {
    const res = await request(app).post('/api/v1/organizations').set(bearer(token)).send({ name: '' });
    expect(res.status).toBe(400);
    expect((res.body.error as { field: string }[]).map((e) => e.field)).toEqual(['name']);
  });

  it('hides other organisations (tenant isolation)', async () => {
    const other = await prisma.organization.create({ data: { name: 'Other' } });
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

  it('rejects an invalid status value on update', async () => {
    const res = await request(app)
      .put(`/api/v1/organizations/${ctx.organizationId}`)
      .set(bearer(token))
      .send({ status: 'bogus' });
    expect(res.status).toBe(400);
    expect((res.body.error as { field: string }[]).map((e) => e.field)).toEqual(['status']);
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
});
