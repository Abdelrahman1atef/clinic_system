import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';
import { ruleFor } from '../../src/modules/platform-audit/platform-audit.registry';
import { PLATFORM_API, PLATFORM_PASSWORD, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';
import { PLATFORM_ROUTES, UNKNOWN, type PlatformRoute } from './routes.fixture';

/**
 * 027 T050 (FR-037–FR-039, MVP v1.22 §17 rule 8): every platform request is recorded — success and refusal — with
 * actor, role, action, target, clinic, outcome, address and user agent; nothing secret ever reaches the log; the
 * database refuses edits; support reads the clinic entries plus their own; an export is recorded as `audit.export`.
 */
const SECRETS = ['Operator-Pass1', 'recovery_code', 'challenge_token', 'access_token', 'refresh', 'totp', 'password'];

const rows = (where: object = {}) => prisma.platformAuditLog.findMany({ where, orderBy: [{ created_at: 'asc' }, { id: 'asc' }] });

beforeAll(() => setLimitOverride('platform-signin', 10_000));
beforeEach(resetDb);
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

const call = (session: PlatformSessionInfo, route: PlatformRoute) => {
  const c = request(app)[route.method](`${PLATFORM_API}${route.path}`).set(platformBearer(session.token)).set('User-Agent', 'audit-test/1.0');
  return route.body ? c.send(route.body) : c;
};

describe('every platform route is recorded exactly once', () => {
  it.each(PLATFORM_ROUTES.map((r) => [`${r.method.toUpperCase()} ${r.path.replace(UNKNOWN, ':id')}`, r] as [string, PlatformRoute]))('%s', async (_name, route) => {
    const owner = await createAdmin({ role: 'platform_owner' });
    const session = await platformSignIn(app, owner);
    if (route.stepUp) await stepUp(app, session);
    await settle();
    const before = await prisma.platformAuditLog.count();
    const res = await call(session, route);
    await settle();
    const after = await rows();
    const fresh = after.slice(before);
    const rule = ruleFor(route.method, route.path.replace(UNKNOWN, ':id').replace('/staff/:id', '/staff/:userId').replace(/\/users\/[0-9a-f-]{36}\/factor-reset$/, '/users/:userId/factor-reset').replace('/queues/messages', '/queues/:name').replace(/\?.*$/, '').replace(/\/channels\/(whatsapp|sms|email)/, '/channels/:channel').replace(/\/limits\/[a-z_]+$/, '/limits/:limit').replace(/\/features\/[a-z0-9.]+$/, '/features/:key').replace(/\/feature-flags\/[a-z0-9.]+$/, '/feature-flags/:key').replace(/\/domains\/[0-9a-f-]{36}\/disable$/, '/domains/:domainId/disable'));
    expect(rule).toBeDefined();
    if (rule?.skip) {
      expect(fresh).toHaveLength(0);
      return;
    }
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toMatchObject({
      platform_admin_id: owner.id,
      role: 'platform_owner',
      outcome: res.status >= 500 ? 'failed' : res.status >= 400 ? 'refused' : 'success',
      user_agent: 'audit-test/1.0',
    });
    expect(fresh[0].ip_address).toBeTruthy();
    const exportAction = route.path.startsWith('/audit-logs') ? 'audit.export' : 'tenant.export';
    expect(fresh[0].action).toBe(route.path.includes('format=csv') ? exportAction : rule!.action);
  });
});

describe('what an entry holds', () => {
  it('records a refusal with the role and the outcome refused', async () => {
    const viewer = await createAdmin({ role: 'platform_viewer' });
    const session = await platformSignIn(app, viewer);
    await settle();
    const res = await request(app).get(`${PLATFORM_API}/admins`).set(platformBearer(session.token));
    expect(res.status).toBe(403);
    await settle();
    const entry = (await rows({ action: 'admin.list' }))[0];
    expect(entry).toMatchObject({ platform_admin_id: viewer.id, role: 'platform_viewer', outcome: 'refused' });
  });

  it('records a failed sign-in with the attempted e-mail and no administrator, and never the password', async () => {
    await request(app).post(`${PLATFORM_API}/auth/login`).send({ email: ' Nobody@Platform.test ', password: PLATFORM_PASSWORD });
    await settle();
    const entry = (await rows({ action: 'auth.login' }))[0];
    expect(entry).toMatchObject({ platform_admin_id: null, role: null, outcome: 'refused', changes: { email: 'nobody@platform.test' } });
    expect(JSON.stringify(entry)).not.toContain(PLATFORM_PASSWORD);
  });

  /**
   * #694 inverted: this read the `auth.factor_verify` entry, which is what a code sign-in wrote. There is no code sign-in now, so the entry a successful
   * sign-in writes is the login itself: under the administrator, with the role and the target, and the attempted e-mail the route recorded. The method
   * (`password`) travels on the log event rather than this row, so it is not asserted here.
   */
  it('records a successful sign-in under the administrator', async () => {
    const admin = await createAdmin();
    await platformSignIn(app, admin);
    await settle();
    const login = (await rows({ action: 'auth.login' }))[0];
    expect(login).toMatchObject({
      platform_admin_id: admin.id, role: 'platform_owner', outcome: 'success', target_id: admin.id, changes: { email: admin.email },
    });
    expect(JSON.stringify(login)).not.toContain(PLATFORM_PASSWORD);
  });

  it('keeps only the allow-listed fields of a request body, with the target', async () => {
    const owner = await createAdmin();
    const session = await platformSignIn(app, owner);
    await stepUp(app, session);
    const res = await request(app)
      .post(`${PLATFORM_API}/admins`)
      .set(platformBearer(session.token))
      .send({ name: 'New Person', email: 'new@platform.test', role: 'platform_viewer', password: 'Sneaky-Pass1', totp_secret: 'ABCDEF', note: 'ignored' });
    expect(res.status).toBe(201);
    await settle();
    const entry = (await rows({ action: 'admin.invite' }))[0];
    expect(entry.changes).toEqual({ name: 'New Person', email: 'new@platform.test', role: 'platform_viewer' });
    expect(entry).toMatchObject({ target_type: 'platform_admin', target_id: res.body.data.id });
  });

  it('never holds a secret, password, code or token anywhere in the log', async () => {
    const admin = await createAdmin();
    const session = await platformSignIn(app, admin);
    await stepUp(app, session);
    await request(app).post(`${PLATFORM_API}/auth/recovery-codes`).set(platformBearer(session.token));
    await request(app).post(`${PLATFORM_API}/auth/change-password`).set(platformBearer(session.token)).send({ current_password: PLATFORM_PASSWORD, new_password: 'Brand-New-Pass9' });
    await settle();
    const dump = JSON.stringify(await rows());
    for (const word of ['Operator-Pass1', 'Brand-New-Pass9', ...admin.recoveryCodes, admin.secret, session.token]) expect(dump).not.toContain(word);
    expect(SECRETS.some((s) => /"changes":\{[^}]*"(password|access_token|totp_secret)"/.test(dump) && s)).toBe(false);
  });

  it('records a CSV export as audit.export', async () => {
    const owner = await createAdmin();
    const session = await platformSignIn(app, owner);
    await stepUp(app, session);
    const res = await request(app).get(`${PLATFORM_API}/audit-logs?format=csv`).set(platformBearer(session.token));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    await settle();
    expect((await rows({ action: 'audit.export' })).length).toBe(1);
  });
});

describe('immutability', () => {
  it('refuses UPDATE and DELETE of an entry', async () => {
    await request(app).post(`${PLATFORM_API}/auth/login`).send({ email: 'x@platform.test', password: 'whatever' });
    await settle();
    const entry = (await rows())[0];
    await expect(prisma.platformAuditLog.update({ where: { id: entry.id }, data: { reason: 'edited' } })).rejects.toThrow(/immutable/);
    await expect(prisma.platformAuditLog.delete({ where: { id: entry.id } })).rejects.toThrow(/immutable/);
    await expect(prisma.platformAuditLog.deleteMany({})).rejects.toThrow(/immutable/);
  });
});

describe('reading the log', () => {
  const seedClinicEntries = async () => {
    const org = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Audited Clinic' } });
    const other = await createAdmin({ role: 'platform_finance' });
    await prisma.platformAuditLog.createMany({
      data: [
        { platform_admin_id: other.id, role: 'platform_finance', action: 'tenant.suspend', organization_id: org.id, outcome: 'success', reason: 'unpaid' },
        { platform_admin_id: other.id, role: 'platform_finance', action: 'auth.login', outcome: 'success' },
      ],
    });
    return { org, other };
  };

  it('lets an owner read everything and filter by clinic, administrator, action, outcome and dates', async () => {
    const owner = await createAdmin();
    const { org, other } = await seedClinicEntries();
    const session = await platformSignIn(app, owner);
    await settle();
    const get = (qs: string) => request(app).get(`${PLATFORM_API}/audit-logs${qs}`).set(platformBearer(session.token));

    const all = await get('');
    expect(all.status).toBe(200);
    expect(all.body.data.total).toBeGreaterThanOrEqual(3);
    expect((await get(`?organization=${org.id}`)).body.data.items.map((i: { action: string }) => i.action)).toEqual(['tenant.suspend']);
    expect((await get(`?admin=${other.id}`)).body.data.total).toBe(2);
    expect((await get('?action=tenant.')).body.data.total).toBe(1);
    expect((await get('?outcome=refused')).body.data.items.every((i: { outcome: string }) => i.outcome === 'refused')).toBe(true);
    expect((await get('?from=2999-01-01')).body.data.total).toBe(0);
    const item = (await get(`?organization=${org.id}`)).body.data.items[0];
    expect(item).toMatchObject({ organization: { id: org.id, name: 'Audited Clinic' }, admin: { id: other.id }, reason: 'unpaid' });
    expect(await get('?page_size=1')).toMatchObject({ body: { data: { page_size: 1 } } });
    expect((await get('?outcome=bogus')).status).toBe(400);
  });

  it('lets support read the clinic entries and their own, but not other administrators\' sign-ins', async () => {
    const support = await createAdmin({ role: 'platform_support' });
    await seedClinicEntries();
    const session = await platformSignIn(app, support);
    await settle();
    const res = await request(app).get(`${PLATFORM_API}/audit-logs?page_size=200`).set(platformBearer(session.token));
    const items = res.body.data.items as Array<{ action: string; admin: { id: string } | null; organization: unknown }>;
    expect(items.some((i) => i.action === 'tenant.suspend')).toBe(true);
    expect(items.some((i) => i.admin?.id === support.id)).toBe(true);
    expect(items.every((i) => i.organization !== null || i.admin?.id === support.id)).toBe(true);
  });

  it('refuses finance and viewers', async () => {
    for (const role of ['platform_finance', 'platform_viewer'] as const) {
      const session = await platformSignIn(app, await createAdmin({ role }));
      expect((await request(app).get(`${PLATFORM_API}/audit-logs`).set(platformBearer(session.token))).status).toBe(403);
    }
  });

  it('refuses the CSV form to support (no export right) and to an owner without a step-up', async () => {
    const support = await platformSignIn(app, await createAdmin({ role: 'platform_support' }));
    expect((await request(app).get(`${PLATFORM_API}/audit-logs?format=csv`).set(platformBearer(support.token))).status).toBe(403);
    const owner = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
    const res = await request(app).get(`${PLATFORM_API}/audit-logs?format=csv`).set(platformBearer(owner.token));
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({ code: 'step_up_required' });
  });

  it('guards formulas in the CSV and includes the header row', async () => {
    const owner = await createAdmin();
    const session = await platformSignIn(app, owner);
    await prisma.platformAuditLog.create({ data: { action: 'tenant.suspend', outcome: 'success', reason: '=HYPERLINK("http://evil")' } });
    await stepUp(app, session);
    const res = await request(app).get(`${PLATFORM_API}/audit-logs?format=csv`).set(platformBearer(session.token));
    const text = res.text;
    expect(text).toContain('Time,Operator,Role,Action,Outcome');
    expect(text).toContain("'=HYPERLINK");
    expect(text).not.toMatch(/,=HYPERLINK/);
  });
});
