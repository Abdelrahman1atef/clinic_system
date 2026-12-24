import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext, ADMIN_EMAIL, ADMIN_PASSWORD } from '../setup/auth';
import { msg } from '../setup/i18n';
import { requirePermissions, type PermissionRequest } from '../../src/middleware/role.middleware';
import * as permissionService from '../../src/modules/permission/permission.service';

/** FR-006 / SC-002 / SC-003: grants are resolved per request; deactivation and role changes apply immediately. */
describe('requirePermission middleware', () => {
  let ctx: SeededContext;
  let ownerToken: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
  });

  it('refuses a deactivated user on the very next request with 401 account_inactive', async () => {
    const { userId, token } = await createUserWithRoles(app, ctx, ['receptionist']);
    expect((await request(app).get('/api/v1/patients').set(bearer(token))).status).toBe(200);

    await prisma.user.update({ where: { id: userId }, data: { status: 'inactive' } });
    const res = await request(app).get('/api/v1/patients').set(bearer(token));
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ status: 'error', message: msg('errors.account_inactive') });
  });

  it('refuses a token whose user no longer exists', async () => {
    const token = jwt.sign(
      { id: '00000000-0000-4000-8000-000000000000', email: 'ghost@test.clinic', organization_id: ctx.organizationId, branch_id: ctx.branchId, roles: ['owner'] },
      process.env.JWT_SECRET as string,
      { audience: 'clinic', issuer: 'clinic-api' }
    );
    const res = await request(app).get('/api/v1/patients').set(bearer(token));
    expect(res.status).toBe(401);
  });

  it('applies a role change on the next request without re-login', async () => {
    const { userId, token } = await createUserWithRoles(app, ctx, ['doctor']);
    expect((await request(app).get('/api/v1/users').set(bearer(token))).status).toBe(403);

    const change = await request(app).put(`/api/v1/users/${userId}/roles`).set(bearer(ownerToken)).send({ role_ids: [ctx.roles.admin] });
    expect(change.status).toBe(200);
    expect(change.body.message).toBe(msg('messages.user_roles_updated'));

    expect((await request(app).get('/api/v1/users').set(bearer(token))).status).toBe(200);
  });

  it('applies a grant change on the next request', async () => {
    const { token } = await createUserWithRoles(app, ctx, ['receptionist']);
    const patient = { branch_id: ctx.branchId, first_name: 'Grant', last_name: 'Probe', phone: '+966500000123', date_of_birth: '1990-01-01', gender: 'male' };
    expect((await request(app).post('/api/v1/patients').set(bearer(token)).send(patient)).status).toBe(201);

    const role = (await request(app).get(`/api/v1/roles/${ctx.roles.receptionist}`).set(bearer(ownerToken))).body.data;
    const without = role.permissions.filter((p: { resource: string; action: string }) => !(p.resource === 'patients' && p.action === 'create'));
    const saved = await request(app).put(`/api/v1/roles/${ctx.roles.receptionist}/permissions`).set(bearer(ownerToken)).send({ permissions: without });
    expect(saved.status).toBe(200);

    expect((await request(app).post('/api/v1/patients').set(bearer(token)).send({ ...patient, phone: '+966500000124' })).status).toBe(403);

    // restore
    await request(app).put(`/api/v1/roles/${ctx.roles.receptionist}/permissions`).set(bearer(ownerToken)).send({ permissions: role.permissions });
  });

  it('grants are additive across roles and the login payload lists effective permissions', async () => {
    const { token, email } = await createUserWithRoles(app, ctx, ['doctor', 'accountant']);
    // doctor alone cannot read payments; accountant can.
    const login = await request(app).post('/api/v1/auth/login').send({ email, password: 'Password123' });
    expect(login.body.data.user.roles.sort()).toEqual(['accountant', 'doctor']);
    expect(login.body.data.user.permissions).toContain('payments:read');
    expect(login.body.data.user.permissions).toContain('encounters:create');
    expect(login.body.data.user.permissions).not.toContain('users:read');
    const decoded = jwt.decode(token) as { roles: string[] };
    expect(decoded.roles.sort()).toEqual(['accountant', 'doctor']);
  });

  it('the login payload carries each grant scope (013 R6: own vs all)', async () => {
    const { email } = await createUserWithRoles(app, ctx, ['doctor']);
    const login = await request(app).post('/api/v1/auth/login').send({ email, password: 'Password123' });
    const scopes = login.body.data.user.scopes as Record<string, string>;
    expect(scopes['encounters:update']).toBe('own');
    expect(Object.keys(scopes).sort()).toEqual([...login.body.data.user.permissions].sort());

    const owner = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(owner.body.data.user.scopes['encounters:update']).toBe('all');
  });
});

describe('requirePermissions (multi-grant gate, 012-documents)', () => {
  const mockRes = () => {
    const res: { statusCode?: number; body?: unknown; status: jest.Mock; json: jest.Mock } = {
      status: jest.fn(function (this: typeof res, code: number) {
        this.statusCode = code;
        return this;
      }),
      json: jest.fn(function (this: typeof res, body: unknown) {
        this.body = body;
        return this;
      }),
    };
    (res as unknown as { req: { t: (k: string) => string } }).req = { t: (k: string) => k };
    return res as unknown as import('express').Response & { statusCode?: number; body?: unknown };
  };

  // 028/#115: a missing grant also asks why the entitlement removed it — null here, so these stay plain permission refusals.
  // (`withheldReason` replaced `grantedButNotEntitled`, which had no caller once the gate moved; the spy went with it.)
  beforeEach(() => {
    jest.spyOn(permissionService, 'withheldReason').mockResolvedValue(null);
  });
  afterEach(() => jest.restoreAllMocks());

  it('calls next when both grants are held (one effectivePermissions lookup)', async () => {
    const spy = jest
      .spyOn(permissionService, 'effectivePermissions')
      .mockResolvedValue([
        { resource: 'documents', action: 'read', scope: 'all' },
        { resource: 'documents', action: 'upload', scope: 'all' },
      ] as never);
    const req = { user: { id: 'u1' } } as unknown as PermissionRequest;
    const res = mockRes();
    const next = jest.fn();

    await requirePermissions(['documents', 'read'], ['documents', 'upload'])(req, res, next);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalled();
    expect(req.permission).toEqual({ resource: 'documents', action: 'read', scope: 'all' });
  });

  it('refuses with 403 when one grant is missing', async () => {
    jest
      .spyOn(permissionService, 'effectivePermissions')
      .mockResolvedValue([{ resource: 'documents', action: 'read', scope: 'all' }] as never);
    // #115: the refusal asks why the entitlement removed the pair - a plain permission refusal is null, and the fake user id
    // below must not reach the database.
    jest.spyOn(permissionService, 'withheldReason').mockResolvedValue(null);
    const req = { user: { id: 'u1' } } as unknown as PermissionRequest;
    const res = mockRes();
    const next = jest.fn();

    await requirePermissions(['documents', 'read'], ['documents', 'upload'])(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it('refuses with 401 when the user is inactive', async () => {
    jest.spyOn(permissionService, 'effectivePermissions').mockResolvedValue(null as never);
    const req = { user: { id: 'u1' } } as unknown as PermissionRequest;
    const res = mockRes();
    const next = jest.fn();

    await requirePermissions(['documents', 'read'], ['documents', 'upload'])(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });
});

// Last, and outside every block: they share one client (#620).
afterAll(disconnectDb);
