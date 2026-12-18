import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { msg } from '../setup/i18n';

/** US2 — role assignment rules (spec §6 rules 3–5, research R7). */
describe('user role assignment', () => {
  let ctx: SeededContext;
  let ownerToken: string;

  const newUser = (role_ids: string[] | undefined, email: string) => ({
    branch_id: ctx.branchId,
    email,
    password: 'Strong123',
    first_name: 'Role',
    last_name: 'Probe',
    role_ids,
  });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('requires at least one role when creating a user', async () => {
    const missing = await request(app).post('/api/v1/users').set(bearer(ownerToken)).send(newUser(undefined, 'a@test.clinic'));
    expect(missing.status).toBe(400);
    expect((missing.body.error as { field: string }[]).map((e) => e.field)).toEqual(['role_ids']);

    const empty = await request(app).post('/api/v1/users').set(bearer(ownerToken)).send(newUser([], 'a@test.clinic'));
    expect(empty.status).toBe(400);
    expect((empty.body.error as { field: string }[]).map((e) => e.field)).toEqual(['role_ids']);
  });

  it('rejects roles that belong to another organisation with a localised field error', async () => {
    const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Other' } });
    const foreign = await prisma.role.create({ data: { organization_id: other.id, name: 'Foreign', slug: 'foreign' } });
    const res = await request(app).post('/api/v1/users').set(bearer(ownerToken)).send(newUser([foreign.id], 'b@test.clinic'));
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(msg('errors.validation_error'));
    expect(res.body.error).toEqual([{ field: 'role_ids', message: expect.stringContaining('') }]);
    expect(res.body.error[0].message).not.toBe('validation.invalid_value'); // localised, not a raw key
  });

  it('requires a non-empty role list when replacing roles', async () => {
    const res = await request(app).put(`/api/v1/users/${ctx.userId}/roles`).set(bearer(ownerToken)).send({ role_ids: [] });
    expect(res.status).toBe(400);
  });

  it('keeps at least one active owner in the organisation', async () => {
    const demote = await request(app).put(`/api/v1/users/${ctx.userId}/roles`).set(bearer(ownerToken)).send({ role_ids: [ctx.roles.admin] });
    expect(demote.status).toBe(409);
    expect(demote.body.message).toBe(msg('errors.last_owner'));

    const deactivate = await request(app).delete(`/api/v1/users/${ctx.userId}`).set(bearer(ownerToken));
    expect(deactivate.status).toBe(409);
    expect(deactivate.body.message).toBe(msg('errors.last_owner'));

    // With a second owner in place the first one may step down.
    const second = await createUserWithRoles(app, ctx, ['owner']);
    const ok = await request(app).put(`/api/v1/users/${ctx.userId}/roles`).set(bearer(ownerToken)).send({ role_ids: [ctx.roles.admin] });
    expect(ok.status).toBe(200);
    expect(ok.body.data.roles.map((r: { slug: string }) => r.slug)).toEqual(['admin']);
    // restore
    await request(app).put(`/api/v1/users/${ctx.userId}/roles`).set(bearer(second.token)).send({ role_ids: [ctx.roles.owner] });
  });

  it('lets only owners grant or revoke the owner role', async () => {
    const admin = await createUserWithRoles(app, ctx, ['admin']);
    const target = await createUserWithRoles(app, ctx, ['doctor']);
    const grant = await request(app).put(`/api/v1/users/${target.userId}/roles`).set(bearer(admin.token)).send({ role_ids: [ctx.roles.owner] });
    expect(grant.status).toBe(403);
    expect(grant.body.message).toBe(msg('errors.owner_role_restricted'));

    const byOwner = await request(app).put(`/api/v1/users/${target.userId}/roles`).set(bearer(ownerToken)).send({ role_ids: [ctx.roles.owner, ctx.roles.doctor] });
    expect(byOwner.status).toBe(200);
    expect(byOwner.body.data.roles.map((r: { slug: string }) => r.slug).sort()).toEqual(['doctor', 'owner']);

    const revoke = await request(app).put(`/api/v1/users/${target.userId}/roles`).set(bearer(admin.token)).send({ role_ids: [ctx.roles.doctor] });
    expect(revoke.status).toBe(403);
  });

  it('scopes users to the caller organisation and lists roles on every payload', async () => {
    const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Other 2' } });
    const branch = await prisma.branch.create({ data: { organization_id: other.id, name: 'B', code: 'B' } });
    const stranger = await prisma.user.create({
      data: { organization_id: other.id, branch_id: branch.id, email: 'stranger@test.clinic', password_hash: 'x', first_name: 'S', last_name: 'T' },
    });
    expect((await request(app).get(`/api/v1/users/${stranger.id}`).set(bearer(ownerToken))).status).toBe(404);
    const list = await request(app).get('/api/v1/users').set(bearer(ownerToken));
    expect(list.body.data.every((u: { roles: unknown[]; organization_id: string }) => Array.isArray(u.roles) && u.organization_id === ctx.organizationId)).toBe(true);
  });
});
