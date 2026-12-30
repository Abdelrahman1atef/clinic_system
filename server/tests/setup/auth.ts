import bcrypt from 'bcryptjs';
import request from 'supertest';
import type { Express } from 'express';
import { prisma } from './db';
import { PERMISSION_CATALOGUE, DEFAULT_ROLE_GRANTS, SYSTEM_ROLES } from '../../src/config/permissions';
import type { SystemRoleSlug } from '../../src/config/permissions';
import { runAsOrganization } from '../../src/shared/request-context';

export const ADMIN_EMAIL = 'admin@test.clinic';
export const ADMIN_PASSWORD = 'Password123';

export interface SeededContext {
  organizationId: string;
  branchId: string;
  /** The `owner` system role. */
  roleId: string;
  userId: string;
  /** Every system role of the organisation by slug. */
  roles: Record<SystemRoleSlug, string>;
}

/**
 * Provisions the permission catalogue and the six §6 system roles with their §20 grants for one
 * organisation — same data the application seeds, written through the test Prisma client so the
 * suites stay independent from the boot sequence.
 */
export const provisionRoles = async (organizationId: string): Promise<Record<SystemRoleSlug, string>> => {
  for (const p of PERMISSION_CATALOGUE) {
    await prisma.permission.upsert({
      where: { resource_action: { resource: p.resource, action: p.action } },
      update: {},
      create: { resource: p.resource, action: p.action },
    });
  }
  const permissions = await prisma.permission.findMany({ select: { id: true, resource: true, action: true } });
  const idOf = new Map(permissions.map((p) => [`${p.resource}:${p.action}`, p.id]));
  const roles = {} as Record<SystemRoleSlug, string>;
  for (const role of SYSTEM_ROLES) {
    const created = await prisma.role.upsert({
      where: { organization_id_slug: { organization_id: organizationId, slug: role.slug } },
      update: {},
      create: {
        organization_id: organizationId,
        slug: role.slug,
        name: role.name,
        description: role.description,
        is_system: true,
        role_permissions: {
          create: DEFAULT_ROLE_GRANTS[role.slug].map((g) => ({ permission_id: idOf.get(`${g.resource}:${g.action}`)!, scope: g.scope })),
        },
      },
    });
    roles[role.slug] = created.id;
  }
  return roles;
};

/**
 * 049 (MVP v1.47 §5 SR2–SR3): what makes a clinic the shared helpers create *set up* for billing — both default consultation
 * fees chosen (0, free) and the billing settings confirmed — so suites that do not test setup readiness are never refused for
 * it. A clinic made by the product starts unset (the provisioning tests prove it); `seedOrgBranchAdmin({ setup: false })`
 * gives a test that unset clinic.
 */
export const setUpBilling = () => ({ default_new_consultation_fee: 0, default_follow_up_fee: 0, billing_confirmed_at: new Date() });

/** Creates one organisation, branch, the six system roles and an active owner user (049: set up unless `setup: false`). */
export const seedOrgBranchAdmin = async ({ setup = true }: { setup?: boolean } = {}): Promise<SeededContext> => {
  const organization = await prisma.organization.create({
    // #250: the shared fixture keeps the clinic it has always been - Saudi, riyals - because the suites built on it are about Saudi behaviour: ZATCA
    // e-invoicing, 15% VAT, the +966 numbers they assert on. A suite that needs another country passes one; the demo seed, not this fixture, is where the
    // Egyptian clinic lives.
    data: { currency: 'SAR', country: 'SA', name: 'Test Clinic', email: 'org@test.clinic', phone: '+966500000000', ...(setup ? setUpBilling() : {}) },
  });
  const branch = await prisma.branch.create({
    data: { organization_id: organization.id, name: 'Main', code: 'MAIN', is_main: true },
  });
  const roles = await provisionRoles(organization.id);
  const user = await prisma.user.create({
    data: {
      organization_id: organization.id,
      // 064: a fresh install's Owner has a sign-in name; the fixture gives the shared Owner the obvious one.
      username: 'admin',
      branch_id: branch.id,
      email: ADMIN_EMAIL,
      password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: 'Admin',
      last_name: 'User',
      user_roles: { create: [{ role_id: roles.owner }] },
    },
  });
  return { organizationId: organization.id, branchId: branch.id, roleId: roles.owner, userId: user.id, roles };
};

/**
 * C1-08: a staff member of ANOTHER organisation, for the `created_by` of a child row built there - the database now refuses a row that points at
 * another clinic's user (parent-tenant guard), so a fixture for a second clinic names that clinic's own people, never `ctx.userId`.
 */
export const staffOf = async (organizationId: string, branchId: string, email = `staff-${organizationId.slice(0, 8)}@other.test`): Promise<string> =>
  (await prisma.user.create({ data: { organization_id: organizationId, branch_id: branchId, email, password_hash: 'x', first_name: 'Other', last_name: 'Staff' } })).id;

/** Creates an active user holding exactly the given roles and returns their id and a bearer token. */
export const createUserWithRoles = async (app: Express, ctx: SeededContext, slugs: SystemRoleSlug[], email?: string) => {
  const address = email ?? `${slugs.join('-')}-${Math.random().toString(36).slice(2, 8)}@test.clinic`;
  const user = await prisma.user.create({
    data: {
      organization_id: ctx.organizationId,
      branch_id: ctx.branchId,
      email: address,
      password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: slugs[0] ?? 'NoRole',
      last_name: 'User',
      user_roles: { create: slugs.map((slug) => ({ role_id: ctx.roles[slug] })) },
    },
  });
  const token = await loginAs(app, address);
  return { userId: user.id, email: address, token };
};

/** Logs in through the real endpoint and returns the bearer token. */
export const loginAs = async (app: Express, email: string | null = ADMIN_EMAIL, password = ADMIN_PASSWORD): Promise<string> => {
  // 064: a member's address is optional now, so a fixture that means to sign in as one must name one. A missing address
  // fails here, loudly, instead of quietly signing in as the Owner.
  if (!email) throw new Error('loginAs: the fixture has no e-mail to sign in with');
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  if (res.status !== 200) {
    throw new Error(`loginAs failed (${res.status}): ${JSON.stringify(res.body)}`);
  }
  return res.body.data.token as string;
};

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

// ---- 026 (R1, R2): the cookie session ----------------------------------------------------------------------

/** Headers `requireSameSiteRequest` needs on `/auth/refresh` and `/auth/logout` (026 R2). */
export const sameSite = () => ({ Origin: 'http://localhost:5173', 'X-Requested-With': 'clinic-web' });

/** Parses the `clinic_rt=<value>; ...` cookie a login/refresh/reset/change-password response sets. */
export const sessionCookieOf = (res: { headers: Record<string, unknown> }): string => {
  const raw = res.headers['set-cookie'] as string[] | string | undefined;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const line = list.find((c) => c.startsWith('clinic_rt='));
  if (!line) throw new Error('No clinic_rt cookie in the response');
  return line.split(';')[0];
};

/** `true` when the response cleared the cookie (Max-Age=0) rather than setting one with a value. */
export const sessionCookieCleared = (res: { headers: Record<string, unknown> }): boolean => {
  const raw = res.headers['set-cookie'] as string[] | string | undefined;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const line = list.find((c) => c.startsWith('clinic_rt='));
  return !!line && /Max-Age=0\b/.test(line) && line.startsWith('clinic_rt=;');
};

/** Logs in through the real endpoint and returns the token pair plus the session cookie, ready to attach. */
export const loginWithCookie = async (app: Express, email = ADMIN_EMAIL, password = ADMIN_PASSWORD) => {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`loginWithCookie failed (${res.status}): ${JSON.stringify(res.body)}`);
  return { token: res.body.data.token as string, cookie: sessionCookieOf(res), body: res.body.data };
};

/**
 * 027: puts an organisation's WhatsApp channel on the platform's shared number (`platform_default`), so a webhook entry
 * received on that number is routed to it (MVP v1.22 §25 P23).
 */
export const useSharedWhatsAppNumber = (organizationId: string) =>
  prisma.tenantChannelSetting.upsert({
    where: { organization_id_channel: { organization_id: organizationId, channel: 'whatsapp' } },
    update: { status: 'platform_default' },
    create: { organization_id: organizationId, channel: 'whatsapp', provider: 'meta', status: 'platform_default' },
  });

// ---- 028 (research R1): the suite runs as `clinic_app`, so row-level security applies to everything a test calls -------

/** Runs `fn` as one organisation — what a request (through `authenticate`) or a job (through `runAsOrganization`) does. */
export const asOrg = <T>(organizationId: string, fn: () => T | PromiseLike<T>): Promise<T> => runAsOrganization(organizationId, fn);

/**
 * Wraps a service (or repository) module so every exported function runs as the organisation `organizationId()` returns
 * at call time — for suites that call services directly instead of through the API.
 */
export const inOrg = <T extends object>(organizationId: () => string, module: T): T =>
  new Proxy(module, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => runAsOrganization(organizationId(), () => (value as (...a: unknown[]) => unknown).apply(target, args));
    },
  });
