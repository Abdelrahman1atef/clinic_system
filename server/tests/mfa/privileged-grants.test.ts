import request from 'supertest';
import bcrypt from 'bcryptjs';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, SeededContext, ADMIN_PASSWORD } from '../setup/auth';
import { env } from '../../src/config/env';
import { runAsOrganization } from '../../src/shared/request-context';
import { isRequired } from '../../src/modules/mfa/mfa.service';

/**
 * Audit C2-11 (spec §6 rule 22, v1.63.18): the second factor follows the privilege, not the role's name. A custom role that holds `users:write` or
 * `roles:write` (copied from the Admin role, say) needs a factor like the Admin role does; a role without them does not.
 */
const login = (email: string) => request(app).post('/api/v1/auth/login').send({ email, password: ADMIN_PASSWORD });
const setEnforcement = (value: boolean) => Object.assign(env as unknown as Record<string, boolean>, { MFA_ENFORCE_PRIVILEGED: value });

describe('the factor is required by privileged grants (C2-11)', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);
  beforeEach(() => setEnforcement(true));
  afterEach(() => setEnforcement(false));

  const customUser = async (slug: string, grants: Array<[string, string]>) => {
    const role = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: slug, slug } });
    for (const [resource, action] of grants) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource, action } } });
      await prisma.rolePermission.create({ data: { role_id: role.id, permission_id: permission.id, scope: 'all' } });
    }
    const email = `${slug}@test.clinic`;
    const user = await prisma.user.create({
      data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: slug, last_name: 'User', user_roles: { create: [{ role_id: role.id }] } },
    });
    return { id: user.id, email };
  };
  // Outside a request the grants are read as the clinic (row-level security), like authenticate does.
  const required = (id: string) => runAsOrganization(ctx.organizationId, () => isRequired({ id, organization: { mfa_required_for_all: false } }));

  it.each([['users', 'write'], ['roles', 'write']])('a custom role holding %s:%s must set up a factor at sign-in', async (resource, action) => {
    const staff = await customUser(`manager-${resource}`, [[resource, action], ['patients', 'read']]);
    expect(await required(staff.id)).toBe(true);
    const first = await login(staff.email);
    expect(first.status).toBe(200);
    expect(first.body.data.challenge).toBe('factor_setup');
    expect(first.body.data.token).toBeUndefined();
  });

  it('a custom role without them signs in as before', async () => {
    const staff = await customUser('front-desk-only', [['patients', 'read'], ['appointments', 'read']]);
    expect(await required(staff.id)).toBe(false);
    const first = await login(staff.email);
    expect(first.status).toBe(200);
    expect(first.body.data.token).toEqual(expect.any(String));
  });

  it('stays off outside production when enforcement is switched off, and the organisation setting still wins', async () => {
    const staff = await customUser('manager-off', [['users', 'write']]);
    setEnforcement(false);
    expect(await required(staff.id)).toBe(false);
    expect(await isRequired({ id: staff.id, organization: { mfa_required_for_all: true } })).toBe(true);
  });
});
