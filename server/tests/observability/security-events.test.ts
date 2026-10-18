import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, sameSite, createUserWithRoles, SeededContext } from '../setup/auth';
import { captureLogs, LogCapture } from '../setup/log-capture';
import { PLATFORM_API, createAdmin } from '../setup/platform';

const settle = () => new Promise((resolve) => setImmediate(resolve));

/** 029 US3 (FR-011): sign-in, permission and rate-limit security signals — never a typed e-mail or password. */
describe('security events (FR-011)', () => {
  let ctx: SeededContext;
  let capture: LogCapture;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);
  beforeEach(() => {
    capture = captureLogs();
  });
  afterEach(() => capture.restore());

  it('logs auth.login.failed(unknown_account) without the typed e-mail or password', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'nobody@test.clinic', password: 'Whatever123!' });
    expect(res.status).toBe(401);
    const [line] = capture.events('auth.login.failed');
    expect(line).toMatchObject({ level: 'warn', realm: 'clinic', reason: 'unknown_account' });
    const text = capture.text();
    expect(text).not.toContain('nobody@test.clinic');
    expect(text).not.toContain('Whatever123!');
  });

  it('logs auth.login.failed(wrong_password) for a real account', async () => {
    await request(app).post('/api/v1/auth/login').send({ email: 'admin@test.clinic', password: 'WrongPassword1!' });
    expect(capture.events('auth.login.failed')[0]).toMatchObject({ reason: 'wrong_password' });
    expect(capture.text()).not.toContain('WrongPassword1!');
  });

  it('logs auth.login.succeeded on a real sign-in', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'admin@test.clinic', password: 'Password123' });
    expect(res.status).toBe(200);
    expect(capture.events('auth.login.succeeded')[0]).toMatchObject({ realm: 'clinic', method: 'password' });
  });

  it('logs auth.logout', async () => {
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'admin@test.clinic', password: 'Password123' });
    const setCookie = login.headers['set-cookie'] as unknown as string[];
    const cookie = setCookie.find((c) => c.startsWith('clinic_rt='))!.split(';')[0];
    await request(app).post('/api/v1/auth/logout').send({}).set('Cookie', cookie).set(sameSite());
    expect(capture.events('auth.logout')[0]).toMatchObject({ realm: 'clinic', all_devices: false });
  });

  it('logs access.denied with the permission reason on a 403', async () => {
    const { token } = await createUserWithRoles(app, ctx, []);
    const res = await request(app).get('/api/v1/roles').set(bearer(token));
    expect(res.status).toBe(403);
    await settle();
    expect(capture.events('access.denied')[0]).toMatchObject({ level: 'warn', reason: 'permission', method: 'GET', route: '/api/v1/roles' });
  });

  // obs-signin-burst groups by `ip`, so the platform realm must carry the caller's address like the clinic realm does.
  it('logs the caller address on platform auth.login.failed (unknown account and wrong password)', async () => {
    const admin = await createAdmin({ role: 'platform_owner' });
    await request(app).post(`${PLATFORM_API}/auth/login`).send({ email: 'nobody@console.test', password: 'Whatever123!' });
    await request(app).post(`${PLATFORM_API}/auth/login`).send({ email: admin.email, password: 'WrongPassword1!' });
    const lines = capture.events('auth.login.failed').filter((line) => line.realm === 'platform');
    expect(lines.map((line) => line.reason)).toEqual(['unknown_account', 'wrong_password']);
    for (const line of lines) expect(typeof line.ip).toBe('string');
    expect(capture.text()).not.toContain('nobody@console.test');
    expect(capture.text()).not.toContain('WrongPassword1!');
  });

  it('logs rate_limit.hit when a signin bucket is exceeded', async () => {
    const { setLimitOverride } = require('../../src/middleware/rate-limit.middleware');
    setLimitOverride('signin', 1);
    try {
      await request(app).post('/api/v1/auth/login').send({ email: 'admin@test.clinic', password: 'Wrong1!' });
      await request(app).post('/api/v1/auth/login').send({ email: 'admin@test.clinic', password: 'Wrong2!' });
      await settle();
      const hits = capture.events('rate_limit.hit');
      expect(hits.length).toBeGreaterThanOrEqual(1);
      expect(hits[0]).toMatchObject({ bucket: 'signin' });
    } finally {
      setLimitOverride('signin', undefined);
    }
  });
});
