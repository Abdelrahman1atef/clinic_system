import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { msg } from '../setup/i18n';
import { DEFAULT_ROLE_GRANTS, PERMISSION_CATALOGUE } from '../../src/config/permissions';

/** US3 — the permission catalogue and role grant editing (contracts/endpoints.md). */
describe('roles & permissions endpoints', () => {
  let ctx: SeededContext;
  let token: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('lists the catalogue grouped by resource with ids and qualifiers', async () => {
    const res = await request(app).get('/api/v1/permissions').set(bearer(token));
    expect(res.status).toBe(200);
    const groups = res.body.data as { resource: string; actions: { id: string; action: string; qualifiers: string[] }[] }[];
    expect(groups.flatMap((g) => g.actions)).toHaveLength(PERMISSION_CATALOGUE.length);
    const appointments = groups.find((g) => g.resource === 'appointments')!;
    expect(appointments.actions.find((a) => a.action === 'read')?.qualifiers).toEqual(['own']);
    expect(appointments.actions.every((a) => typeof a.id === 'string')).toBe(true);
    const reports = groups.find((g) => g.resource === 'reports')!;
    expect(reports.actions[0].qualifiers.sort()).toEqual(['financial', 'summary']);
  });

  it('returns a role with its grants and user count', async () => {
    const res = await request(app).get(`/api/v1/roles/${ctx.roles.owner}`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.slug).toBe('owner');
    // The Owner sees every configured default grant; care-episode transfer, takeover and financial-decision writes are deliberately absent.
    const roleGrants = DEFAULT_ROLE_GRANTS.owner;
    expect(res.body.data.permissions).toHaveLength(roleGrants.length);
    expect(res.body.data.permissions.filter((permission: { resource: string }) => permission.resource === 'staff_chat')).toEqual([
      { resource: 'staff_chat', action: 'manage', scope: 'all' },
    ]);
    expect(res.body.data.user_count).toBe(1);
  });

  it('refuses to change the owner grants', async () => {
    const res = await request(app).put(`/api/v1/roles/${ctx.roles.owner}/permissions`).set(bearer(token)).send({ permissions: [] });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('errors.owner_role_locked'));
  });

  it('replaces the grants of a system role, honouring qualifiers', async () => {
    const res = await request(app)
      .put(`/api/v1/roles/${ctx.roles.assistant}/permissions`)
      .set(bearer(token))
      .send({ permissions: [{ resource: 'patients', action: 'read' }, { resource: 'appointments', action: 'read', scope: 'own' }] });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(msg('messages.role_permissions_updated'));
    const sorted = [...(res.body.data.permissions as { resource: string }[])].sort((a, b) => a.resource.localeCompare(b.resource));
    expect(sorted).toEqual([
      { resource: 'appointments', action: 'read', scope: 'own' },
      { resource: 'patients', action: 'read', scope: 'all' },
    ]);
  });

  it('rejects unknown pairs and disallowed qualifiers', async () => {
    const unknown = await request(app)
      .put(`/api/v1/roles/${ctx.roles.assistant}/permissions`)
      .set(bearer(token))
      .send({ permissions: [{ resource: 'rockets', action: 'launch' }] });
    expect(unknown.status).toBe(400);
    expect((unknown.body.error as { field: string }[]).map((e) => e.field)).toEqual(['permissions']);

    const badScope = await request(app)
      .put(`/api/v1/roles/${ctx.roles.assistant}/permissions`)
      .set(bearer(token))
      .send({ permissions: [{ resource: 'patients', action: 'read', scope: 'own' }] });
    expect(badScope.status).toBe(400);
  });

  it('creates a custom role in the caller organisation and refuses to delete it while assigned', async () => {
    const created = await request(app).post('/api/v1/roles').set(bearer(token)).send({ name: 'Lab Tech', slug: 'lab_tech' });
    expect(created.status).toBe(201);
    expect(created.body.data.organization_id).toBe(ctx.organizationId);
    expect(created.body.data.permissions).toEqual([]);
    expect(created.body.data.is_system).toBe(false);

    const duplicate = await request(app).post('/api/v1/roles').set(bearer(token)).send({ name: 'Lab Tech 2', slug: 'lab_tech' });
    expect(duplicate.status).toBe(409);

    const holder = await createUserWithRoles(app, ctx, ['doctor']);
    await request(app).put(`/api/v1/users/${holder.userId}/roles`).set(bearer(token)).send({ role_ids: [created.body.data.id] });
    const inUse = await request(app).delete(`/api/v1/roles/${created.body.data.id}`).set(bearer(token));
    expect(inUse.status).toBe(409);
    expect(inUse.body.message).toBe(msg('errors.role_in_use'));

    await request(app).put(`/api/v1/users/${holder.userId}/roles`).set(bearer(token)).send({ role_ids: [ctx.roles.doctor] });
    expect((await request(app).delete(`/api/v1/roles/${created.body.data.id}`).set(bearer(token))).status).toBe(200);
  });
});
