import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';
import { outbox, resetOutbox } from '../../src/shared/mailer';

/**
 * Finish plan D14 (audit C2-15; withdraws MVP v1.39 §25 rule P61): the console never hands a new clinic's Owner a typed password -
 * nobody but the Owner may know it. The Owner always gets the e-mailed set-password link; a request that still sends a
 * `temporary_password` is refused, and no clinic is made.
 */
let operator: PlatformSessionInfo;
let n = 0;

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

describe('a clinic created from the console (D14: the Owner always sets their own password)', () => {
  it('sends the set-password e-mail and marks nothing for a first-time password', async () => {
    const payload = body({});
    const res = await create(payload);
    expect(res.status).toBe(201);
    expect(res.body.data.owner).toMatchObject({ email: payload.owner.email, first_sign_in: 'set_password_link' });
    expect(outbox).toHaveLength(1);
    expect((await identityOf(payload.owner.email)).must_change_password).toBe(false);
  });

  it('refuses a typed first-time password (400 on the field) and creates nothing', async () => {
    const payload = body({ temporary_password: 'Clinic-Start-2026' });
    const res = await create(payload);
    expect(res.status).toBe(400);
    expect((res.body.error as { field: string }[]).map((e) => e.field)).toContain('owner.temporary_password');
    expect(await prisma.organization.count({ where: { slug: payload.organization.slug } })).toBe(0);
    expect(outbox).toHaveLength(0);
  });

  it('leaves the Owner with a password nobody holds until the link is used', async () => {
    const payload = body({});
    expect((await create(payload)).status).toBe(201);
    expect((await login(payload.owner.email, 'Clinic-Start-2026')).status).toBe(401);
  });
});
