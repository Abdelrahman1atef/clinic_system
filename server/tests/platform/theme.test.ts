import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { PLATFORM_API, consoleHeaders, createAdmin, platformBearer, platformSignIn } from '../setup/platform';

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

/** 030 (MVP v1.25 §3 T3, §25 PlatformAdmin.theme): the operator's own console theme. */
describe('PUT /platform/auth/me/theme', () => {
  beforeAll(() => setLimitOverride('platform-signin', 10_000));
  beforeEach(resetDb);
  afterAll(async () => {
    setLimitOverride('platform-signin', undefined);
    await disconnectDb();
  });

  it('saves the caller’s choice only and returns it', async () => {
    const me = await createAdmin({ role: 'platform_viewer' });
    const other = await createAdmin({ role: 'platform_owner' });
    const session = await platformSignIn(app, me);
    const res = await request(app).put(`${PLATFORM_API}/auth/me/theme`).set(platformBearer(session.token)).send({ theme: 'dark' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ theme: 'dark' });
    expect((await prisma.platformAdmin.findUnique({ where: { id: me.id } }))?.theme).toBe('dark');
    expect((await prisma.platformAdmin.findUnique({ where: { id: other.id } }))?.theme).toBe('system');
  });

  it.each([[{ theme: 'purple' }], [{}], [{ theme: true }]])('refuses %j', async (body) => {
    const session = await platformSignIn(app, await createAdmin());
    const res = await request(app).put(`${PLATFORM_API}/auth/me/theme`).set(platformBearer(session.token)).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.map((e: { field: string }) => e.field)).toEqual(['theme']);
  });

  it('needs a platform session', async () => {
    expect((await request(app).put(`${PLATFORM_API}/auth/me/theme`).send({ theme: 'dark' })).status).toBe(401);
    await seedOrgBranchAdmin();
    const clinicToken = await loginAs(app);
    expect((await request(app).put(`${PLATFORM_API}/auth/me/theme`).set(bearer(clinicToken)).send({ theme: 'dark' })).status).toBe(401);
  });

  it('travels with every admin payload (me, refresh, sign-in)', async () => {
    const admin = await createAdmin();
    await prisma.platformAdmin.update({ where: { id: admin.id }, data: { theme: 'light' } });
    const session = await platformSignIn(app, admin);
    const me = await request(app).get(`${PLATFORM_API}/auth/me`).set(platformBearer(session.token));
    expect(me.body.data.admin.theme).toBe('light');
    const refresh = await request(app).post(`${PLATFORM_API}/auth/refresh`).set(consoleHeaders()).set('Cookie', session.cookie).send({});
    expect(refresh.status).toBe(200);
    expect(refresh.body.data.admin.theme).toBe('light');
  });

  it('is recorded in the platform audit log with the new value only', async () => {
    const admin = await createAdmin();
    const session = await platformSignIn(app, admin);
    await request(app).put(`${PLATFORM_API}/auth/me/theme`).set(platformBearer(session.token)).send({ theme: 'system' });
    await settle();
    const entry = await prisma.platformAuditLog.findFirst({ where: { action: 'auth.theme' }, orderBy: { created_at: 'desc' } });
    expect(entry).toMatchObject({ platform_admin_id: admin.id, target_type: 'platform_admin', outcome: 'success' });
    expect(entry?.changes).toEqual({ theme: 'system' });
  });
});
