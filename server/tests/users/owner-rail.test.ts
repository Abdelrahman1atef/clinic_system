import fs from 'fs';
import path from 'path';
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
  // Audit SEC-02 / G8 (finish plan B1): single pairs the Owner alone may hold, and audit-log reading only for the system Owner / Admin roles.
  describe('Owner-only pairs (SEC-02) and the system-role-only audit log (G8)', () => {
    const grantsOf = (resource: string, action: string) => [{ resource: 'users', action: 'read', scope: 'all' }, { resource, action, scope: 'all' }];
    const putPermissions = (roleId: string, permissions: unknown[]) => request(app).put(`/api/v1/roles/${roleId}/permissions`).set(bearer(ownerToken)).send({ permissions });

    it.each([['organization', 'write'], ['domains', 'write'], ['einvoicing', 'manage']])('refuses giving a role %s:%s (400 errors.owner_only_grant)', async (resource, action) => {
      const created = await request(app).post('/api/v1/roles').set(bearer(ownerToken)).send({ name: `Custom ${resource}`, slug: `custom_${resource}` });
      expect(created.status).toBe(201);
      for (const roleId of [created.body.data.id as string, ctx.roles.admin]) {
        const put = await putPermissions(roleId, grantsOf(resource, action));
        expect(put.status).toBe(400);
        expect(put.body.error).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'permissions', message: msg('errors.owner_only_grant') })]));
      }
    });

    it('refuses audit_logs:read on a custom role but keeps it on the Admin role', async () => {
      const created = await request(app).post('/api/v1/roles').set(bearer(ownerToken)).send({ name: 'Auditor', slug: 'auditor' });
      expect((await putPermissions(created.body.data.id, grantsOf('audit_logs', 'read'))).status).toBe(400);
      expect((await putPermissions(ctx.roles.admin, grantsOf('audit_logs', 'read'))).status).toBe(200);
    });

    it('copying a role never carries organization:write, domains:write or (to a custom role) audit_logs:read', async () => {
      const copy = await request(app).post('/api/v1/roles').set(bearer(ownerToken)).send({ name: 'Copy of owner', slug: 'copy_of_owner', copy_from_role_id: ctx.roles.owner });
      expect(copy.status).toBe(201);
      const pairs = (await prisma.rolePermission.findMany({ where: { role_id: copy.body.data.id }, select: { permission: { select: { resource: true, action: true } } } })).map((c) => `${c.permission.resource}:${c.permission.action}`);
      expect(pairs).not.toContain('organization:write');
      expect(pairs).not.toContain('domains:write');
      expect(pairs).not.toContain('audit_logs:read');
    });

    it('ignores such grants already sitting on another role (written before this rule), and the data step removes them', async () => {
      const custom = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Legacy', slug: 'legacy_wide', description: null } });
      for (const [resource, action] of [['organization', 'write'], ['domains', 'write'], ['audit_logs', 'read']]) {
        const permission = await prisma.permission.findFirstOrThrow({ where: { resource, action } });
        await prisma.rolePermission.create({ data: { role_id: custom.id, permission_id: permission.id, scope: 'all' } });
      }
      const legacyUser = await createUserWithRoles(app, ctx, ['doctor']);
      await prisma.userRole.create({ data: { user_id: legacyUser.userId, role_id: custom.id } });
      expect((await request(app).get('/api/v1/audit-logs').set(bearer(legacyUser.token))).status).toBe(403);
      expect((await request(app).put(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(legacyUser.token)).send({ name: 'Hijacked' })).status).toBe(403);

      const dir = path.join(__dirname, '../../prisma/migrations');
      const folder = fs.readdirSync(dir).find((f) => f.endsWith('_owner_only_grants_cleanup')) as string;
      const sql = fs.readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8');
      const statement = sql.slice(sql.indexOf('-- ---- DATA STEP')).split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n').trim().replace(/;$/, '');
      await prisma.$executeRawUnsafe(statement);
      expect(await prisma.rolePermission.count({ where: { role_id: custom.id } })).toBe(0);
      // the system Owner and Admin roles keep what §20 gives them
      expect(await prisma.rolePermission.count({ where: { role_id: ctx.roles.owner, permission: { resource: 'organization', action: 'write' } } })).toBe(1);
      expect(await prisma.rolePermission.count({ where: { role_id: ctx.roles.admin, permission: { resource: 'audit_logs', action: 'read' } } })).toBe(1);
    });
  });
});
