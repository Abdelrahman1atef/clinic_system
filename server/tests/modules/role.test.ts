import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { msg } from '../setup/i18n';

describe('role module (FR-011, spec §6 rule 2)', () => {
  let ctx: SeededContext;
  let token: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('rejects a slug that is not lowercase snake_case', async () => {
    const res = await request(app)
      .post('/api/v1/roles')
      .set(bearer(token))
      .send({ organization_id: ctx.organizationId, name: 'Front Desk', slug: 'Front-Desk' });
    expect(res.status).toBe(400);
    expect((res.body.error as { field: string }[]).map((e) => e.field)).toEqual(['slug']);
  });

  it('creates, lists, updates and deletes a custom role', async () => {
    const created = await request(app)
      .post('/api/v1/roles')
      .set(bearer(token))
      .send({ organization_id: ctx.organizationId, name: 'Front Desk', slug: 'front_desk', description: 'Reception' });
    expect(created.status).toBe(201);
    expect(created.body.message).toBe(msg('messages.role_created'));
    const id = created.body.data.id as string;

    const list = await request(app).get('/api/v1/roles').set(bearer(token));
    expect((list.body.data as { slug: string }[]).map((r) => r.slug).sort()).toEqual(['front_desk', 'super_admin']);

    const updated = await request(app).put(`/api/v1/roles/${id}`).set(bearer(token)).send({ name: 'Reception Desk' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.name).toBe('Reception Desk');

    const removed = await request(app).delete(`/api/v1/roles/${id}`).set(bearer(token));
    expect(removed.status).toBe(200);
    expect(removed.body.message).toBe(msg('messages.role_deleted'));
  });

  it('refuses to delete a system role', async () => {
    const res = await request(app).delete(`/api/v1/roles/${ctx.roleId}`).set(bearer(token));
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ status: 'error', message: msg('errors.system_role_locked') });
  });

  it('refuses to change the slug of a system role but allows other edits', async () => {
    const renamed = await request(app).put(`/api/v1/roles/${ctx.roleId}`).set(bearer(token)).send({ slug: 'owner' });
    expect(renamed.status).toBe(409);
    expect(renamed.body.message).toBe(msg('errors.system_role_locked'));

    const same = await request(app)
      .put(`/api/v1/roles/${ctx.roleId}`)
      .set(bearer(token))
      .send({ slug: 'super_admin', description: 'Full access' });
    expect(same.status).toBe(200);
    expect(same.body.data.description).toBe('Full access');
  });

  it('returns 404 for an unknown role', async () => {
    const res = await request(app).put('/api/v1/roles/00000000-0000-4000-8000-000000000000').set(bearer(token)).send({ name: 'x' });
    expect(res.status).toBe(404);
    expect(res.body.message).toBe(msg('errors.role_not_found'));
  });
});
