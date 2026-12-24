import request from 'supertest';
import bcrypt from 'bcryptjs';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, SeededContext, ADMIN_PASSWORD } from '../setup/auth';
import { env } from '../../src/config/env';
import { runAsOrganization } from '../../src/shared/request-context';
import { isRequired } from '../../src/modules/mfa/mfa.service';

/**
 * Audit C2-11 (spec §6 rule 22, v1.63.18): the second factor followed the privilege, not the role's name - a custom role holding `users:write` or
 * `roles:write` needed a factor like the Admin role did.
 *
 * **The owner removed the factor from every profile on 2026-12-24**, so the rule no longer decides a sign-in. It is kept and exercised through a
 * capability object that asks for the factor, because that is the revert path: the day the decision is reversed, the rule is still correct and still
 * tested. The cases assert both halves - nothing is asked on the shipped profile, and the privilege rule answers exactly as it did when asked.
 */
import { capabilitiesOf } from '../../src/config/env';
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
  // What the product asks today, and what it would ask if the capability were switched back on.
  const required = (id: string) => runAsOrganization(ctx.organizationId, () => isRequired({ id, organization: { mfa_required_for_all: false } }));
  const asking = { ...capabilitiesOf({ DEPLOYMENT_PROFILE: 'hosted', LOCAL_CONSOLE_ENABLED: false }), mfa: true };
  const requiredIfAsked = (id: string, organization = { mfa_required_for_all: false }) =>
    runAsOrganization(ctx.organizationId, () => isRequired({ id, organization }, asking));

  it.each([['users', 'write'], ['roles', 'write']])('a custom role holding %s:%s would need a factor, and is not asked for one today', async (resource, action) => {
    const staff = await customUser(`manager-${resource}`, [[resource, action], ['patients', 'read']]);
    // The rule, still correct when a capability asks for it.
    expect(await requiredIfAsked(staff.id)).toBe(true);
    // The product, which does not.
    expect(await required(staff.id)).toBe(false);
    const first = await login(staff.email);
    expect(first.status).toBe(200);
    expect(first.body.data.challenge).toBeUndefined();
    expect(first.body.data.token).toEqual(expect.any(String));
  });

  it('a custom role without them signs in as before', async () => {
    const staff = await customUser('front-desk-only', [['patients', 'read'], ['appointments', 'read']]);
    expect(await required(staff.id)).toBe(false);
    const first = await login(staff.email);
    expect(first.status).toBe(200);
    expect(first.body.data.token).toEqual(expect.any(String));
  });

  it('answers nothing on the shipped profile even when the organisation requires it, and the rule still wins when a capability asks', async () => {
    const staff = await customUser('manager-off', [['users', 'write']]);
    setEnforcement(false);
    expect(await required(staff.id)).toBe(false);
    // The organisation setting used to win over everything but the profile. It no longer decides a sign-in, and it would again if the capability asked.
    expect(await runAsOrganization(ctx.organizationId, () => isRequired({ id: staff.id, organization: { mfa_required_for_all: true } }))).toBe(false);
    expect(await requiredIfAsked(staff.id, { mfa_required_for_all: true })).toBe(true);
  });
});
