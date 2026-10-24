import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';
import { outbox, resetOutbox } from '../../src/shared/mailer';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';

/**
 * Owner 2026-10-24 (MVP v1.39 §25 rule P61, §6 rule 34): the console may give a new clinic's Owner a first-time password instead of
 * the e-mailed set-password link. A right first-time password opens no session — it answers a single-use set-password token; the
 * Owner's own password ends it, and the first-time one never works again.
 */
let operator: PlatformSessionInfo;
let n = 0;
const FIRST = 'Clinic-Start-2026';

const body = (owner: Record<string, unknown>) => {
  n += 1;
  return {
    organization: { name: 'Al Shifa Dental', slug: `al-shifa-${n}`, type: 'dental_clinic', country: 'SA', currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'ar' },
    branch: { name: 'Main', code: 'MAIN', country: 'SA' },
    owner: { first_name: 'Sami', last_name: 'Nasser', email: `sami${n}@alshifa.test`, ...owner },
  };
};
const create = (payload: unknown) => request(app).post(`${PLATFORM_API}/tenants`).set(platformBearer(operator.token)).send(payload as object);
const login = (email: string, password: string) => request(app).post('/api/v1/auth/login').send({ email, password });
const identityOf = async (email: string) => prisma.identity.findFirstOrThrow({ where: { email } });

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  setLimitOverride('signin', 10_000);
  await resetDb();
  operator = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
  await stepUp(app, operator);
});
beforeEach(() => resetOutbox());
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  setLimitOverride('signin', undefined);
  await disconnectDb();
});

describe('a clinic created with a first-time Owner password (§25 P61, §6 rule 34)', () => {
  it('sends no e-mail, marks the person, and keeps the password out of the platform audit log', async () => {
    const payload = body({ temporary_password: FIRST });
    const res = await create(payload);
    expect(res.status).toBe(201);
    expect(res.body.data.owner).toMatchObject({ email: payload.owner.email, first_sign_in: 'temporary_password' });
    expect(outbox).toHaveLength(0);
    expect((await identityOf(payload.owner.email)).must_change_password).toBe(true);

    await settle();
    const entry = await prisma.platformAuditLog.findFirstOrThrow({ where: { action: 'tenant.create' }, orderBy: { created_at: 'desc' } });
    expect(JSON.stringify(entry)).not.toContain(FIRST);
  });

  it('the first-time password answers a set-password token and no session; the Owner\'s own password ends it', async () => {
    const payload = body({ temporary_password: FIRST });
    expect((await create(payload)).status).toBe(201);

    const first = await login(payload.owner.email, FIRST);
    expect(first.status).toBe(200);
    expect(first.body.data.password_change.token).toEqual(expect.any(String));
    expect(first.body.data.password_change.expires_in).toBeGreaterThan(0);
    expect(first.body.data.accessToken).toBeUndefined();
    expect(String(first.headers['set-cookie'] ?? '')).not.toContain('clinic_rt=');

    const set = await request(app).post('/api/v1/auth/reset-password').send({ token: first.body.data.password_change.token, newPassword: 'Sami-Own-Pass9' });
    expect(set.status).toBe(200);
    expect((await identityOf(payload.owner.email)).must_change_password).toBe(false);

    expect((await login(payload.owner.email, FIRST)).status).toBe(401);
    const own = await login(payload.owner.email, 'Sami-Own-Pass9');
    expect(own.status).toBe(200);
    expect(own.body.data.password_change).toBeUndefined();
  });

  it('a wrong password is refused as ever (no token)', async () => {
    const payload = body({ temporary_password: FIRST });
    expect((await create(payload)).status).toBe(201);
    const wrong = await login(payload.owner.email, 'Not-The-Pass1');
    expect(wrong.status).toBe(401);
    expect(wrong.body.data?.password_change).toBeUndefined();
  });

  it('refuses a weak or well-known first-time password (400 on the field, as every console form) and creates nothing', async () => {
    for (const temporary_password of ['short1A', 'alllowercase1', 'Password123']) {
      const payload = body({ temporary_password });
      const res = await create(payload);
      expect(res.status).toBe(400);
      expect((res.body.error as { field: string }[]).map((e) => e.field)).toContain('owner.temporary_password');
      expect(await prisma.organization.count({ where: { slug: payload.organization.slug } })).toBe(0);
    }
  });

  it('without one, the Owner still gets the set-password e-mail (unchanged)', async () => {
    const payload = body({});
    const res = await create(payload);
    expect(res.status).toBe(201);
    expect(res.body.data.owner.first_sign_in).toBe('set_password_link');
    expect(outbox).toHaveLength(1);
    expect((await identityOf(payload.owner.email)).must_change_password).toBe(false);
  });
});
