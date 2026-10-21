import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb, prisma } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { msg } from '../setup/i18n';

/**
 * MVP v1.29 §6 rule 26 (project audit AUD-18, AUD-19): an Admin who could set the Owner's password, e-mail or status,
 * delete them or reset their second factor could sign in as the Owner; and an Admin who could give a role the
 * Subscription or Support Access grants could hold Owner-only powers. Only an Owner may do the former; the latter
 * grants stay on the owner role.
 */
describe('owner account rail and owner-only grants (audit AUD-18, AUD-19)', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  let admin: { userId: string; token: string };
  let doctor: { userId: string; token: string };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    admin = await createUserWithRoles(app, ctx, ['admin']);
    doctor = await createUserWithRoles(app, ctx, ['doctor']);
  });
  afterAll(disconnectDb);

  const refused = (res: request.Response) => {
    expect(res.status).toBe(403);
    expect(res.body.message).toBe(msg('errors.owner_account_restricted'));
  };

  it("refuses an Admin changing the Owner's password, e-mail or status", async () => {
    refused(await request(app).put(`/api/v1/users/${ctx.userId}`).set(bearer(admin.token)).send({ password: 'Another-Pass1' }));
    refused(await request(app).put(`/api/v1/users/${ctx.userId}`).set(bearer(admin.token)).send({ email: 'taken-over@test.clinic' }));
    refused(await request(app).put(`/api/v1/users/${ctx.userId}`).set(bearer(admin.token)).send({ status: 'inactive' }));
    const owner = await prisma.user.findUnique({ where: { id: ctx.userId }, select: { email: true, status: true } });
    expect(owner).toEqual({ email: 'admin@test.clinic', status: 'active' });
  });

  it("refuses an Admin deleting the Owner or resetting the Owner's second factor", async () => {
    refused(await request(app).delete(`/api/v1/users/${ctx.userId}`).set(bearer(admin.token)));
    refused(await request(app).post(`/api/v1/users/${ctx.userId}/factor/reset`).set(bearer(admin.token)));
  });

  it('lets an Admin still manage other staff, and an Owner manage another Owner', async () => {
    expect((await request(app).put(`/api/v1/users/${doctor.userId}`).set(bearer(admin.token)).send({ password: 'Another-Pass1' })).status).toBe(200);
    const second = await createUserWithRoles(app, ctx, ['owner']);
    expect((await request(app).put(`/api/v1/users/${second.userId}`).set(bearer(ownerToken)).send({ email: 'second-owner@test.clinic' })).status).toBe(200);
    // Non-account fields of an Owner stay editable by an Admin (rule 26 names e-mail, password, status, deletion, factor).
    expect((await request(app).put(`/api/v1/users/${second.userId}`).set(bearer(admin.token)).send({ first_name: 'Renamed' })).status).toBe(200);
  });

  it('refuses giving a non-owner role an Owner-only grant and drops them when copying the owner role', async () => {
    const put = await request(app)
      .put(`/api/v1/roles/${ctx.roles.admin}/permissions`)
      .set(bearer(ownerToken))
      .send({ permissions: [{ resource: 'users', action: 'read', scope: 'all' }, { resource: 'subscription', action: 'manage', scope: 'all' }] });
    expect(put.status).toBe(400);
    expect(put.body.error).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'permissions', message: msg('errors.owner_only_grant') })]));

    const copy = await request(app)
      .post('/api/v1/roles')
      .set(bearer(admin.token))
      .send({ name: 'Super', slug: 'super', copy_from_role_id: ctx.roles.owner });
    expect(copy.status).toBe(201);
    const copied = await prisma.rolePermission.findMany({ where: { role_id: copy.body.data.id }, select: { permission: { select: { resource: true } } } });
    expect(copied.length).toBeGreaterThan(0);
    expect(copied.map((c) => c.permission.resource)).not.toEqual(expect.arrayContaining(['subscription']));
    expect(copied.map((c) => c.permission.resource)).not.toEqual(expect.arrayContaining(['support_access']));
  });

  it('ignores an Owner-only grant already sitting on another role', async () => {
    // A grant written before rule 26 existed (straight into the table).
    const permission = await prisma.permission.findFirstOrThrow({ where: { resource: 'subscription', action: 'read' } });
    await prisma.rolePermission.create({ data: { role_id: ctx.roles.admin, permission_id: permission.id, scope: 'all' } });
    const res = await request(app).get('/api/v1/subscription').set(bearer(admin.token));
    expect(res.status).toBe(403);
  });
});
