import request from 'supertest';
import app from '../../src/app';
import { env } from '../../src/config/env';
import { resetDb, disconnectDb } from '../setup/db';
import { PLATFORM_API, PLATFORM_PASSWORD, createAdmin } from '../setup/platform';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';

/**
 * 027 T035 (FR-024, MVP v1.22 §25 P6): outside the allowed addresses the platform API answers a plain 404 — it does not
 * reveal that a console exists — and the clinic API is untouched. In production the list is required (env test).
 */
const mutable = env as unknown as Record<string, string>;
const saved = mutable.PLATFORM_ALLOWED_IPS;

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
});
afterEach(() => {
  mutable.PLATFORM_ALLOWED_IPS = saved;
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

const loginCall = (email: string) => request(app).post(`${PLATFORM_API}/auth/login`).send({ email, password: PLATFORM_PASSWORD });

/** Supertest connects over loopback, so the client address is 127.0.0.1 (or its IPv4-mapped form). */
describe('allowed addresses', () => {
  it('allows everyone when no list is configured (development and test)', async () => {
    mutable.PLATFORM_ALLOWED_IPS = '';
    const admin = await createAdmin();
    expect((await loginCall(admin.email)).status).toBe(200);
  });

  it('allows a listed address (and a CIDR that contains it)', async () => {
    const admin = await createAdmin();
    for (const list of ['127.0.0.1', '127.0.0.0/8', '203.0.113.9 127.0.0.1']) {
      mutable.PLATFORM_ALLOWED_IPS = list;
      expect((await loginCall(admin.email)).status).toBe(200);
    }
  });

  it('answers a plain 404 to any other address, on every platform route, whatever the credentials', async () => {
    mutable.PLATFORM_ALLOWED_IPS = '203.0.113.9';
    const admin = await createAdmin();
    const login = await loginCall(admin.email);
    expect(login.status).toBe(404);
    // The same answer as a route that does not exist: nothing about a console is revealed.
    const missing = await request(app).get('/api/v1/platform-no-such-route');
    expect(login.body.message).toBe(missing.body.message);
    for (const path of ['/auth/me', '/admins', '/auth/refresh', '/auth/factor/verify']) {
      expect((await request(app).get(`${PLATFORM_API}${path}`)).status).toBe(404);
      expect((await request(app).post(`${PLATFORM_API}${path}`).send({})).status).toBe(404);
    }
  });

  it('does not affect the clinic API', async () => {
    mutable.PLATFORM_ALLOWED_IPS = '203.0.113.9';
    expect((await request(app).get('/health')).status).toBe(200);
    expect((await request(app).post('/api/v1/auth/login').send({ email: 'nobody@clinic.test', password: 'x' })).status).toBe(401);
  });

  it('cannot be bypassed with a forged X-Forwarded-For (proxy hops are not trusted in development)', async () => {
    mutable.PLATFORM_ALLOWED_IPS = '203.0.113.9';
    const res = await request(app).get(`${PLATFORM_API}/auth/me`).set('X-Forwarded-For', '203.0.113.9');
    expect(res.status).toBe(404);
  });
});
