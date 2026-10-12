import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../../src/app';
import { env } from '../../src/config/env';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer } from '../setup/auth';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn } from '../setup/platform';
import { platformSecret } from '../../src/modules/platform-auth/platform-auth.constants';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';

/**
 * 027 T034 (FR-021, SC-006, constitution 1.3.0): the two realms never accept each other's tokens — a clinic token on a
 * platform route and a platform token on a clinic route are both 401, and the audience is checked both ways.
 */
const PLATFORM_PROBES: Array<['get' | 'post', string]> = [
  ['get', '/auth/me'],
  ['get', '/admins'],
  ['post', '/auth/step-up'],
  ['post', '/auth/recovery-codes'],
];

const CLINIC_PROBES = ['/api/v1/patients', '/api/v1/users', '/api/v1/branches', '/api/v1/roles', '/api/v1/appointments'];

describe('realm separation', () => {
  let clinicToken: string;
  let platformToken: string;

  beforeAll(async () => {
    setLimitOverride('platform-signin', 10_000);
    await resetDb();
    await seedOrgBranchAdmin();
    clinicToken = await loginAs(app);
    platformToken = (await platformSignIn(app, await createAdmin())).token;
  });
  afterAll(async () => {
    setLimitOverride('platform-signin', undefined);
    await disconnectDb();
  });

  it.each(PLATFORM_PROBES)('a clinic token on %s %s → 401', async (method, path) => {
    const call = method === 'get' ? request(app).get(`${PLATFORM_API}${path}`) : request(app).post(`${PLATFORM_API}${path}`).send({});
    const res = await call.set(bearer(clinicToken));
    expect(res.status).toBe(401);
  });

  it.each(CLINIC_PROBES)('a platform token on %s → 401', async (path) => {
    const res = await request(app).get(path).set(platformBearer(platformToken));
    expect(res.status).toBe(401);
  });

  it('a platform token cannot change a clinic password', async () => {
    const res = await request(app)
      .post('/api/v1/auth/change-password')
      .set(platformBearer(platformToken))
      .send({ current_password: 'x', new_password: 'Abcdefg1' });
    expect(res.status).toBe(401);
  });

  describe('the audience is checked both ways', () => {
    const claims = { sub: '00000000-0000-4000-8000-000000000001', role: 'platform_owner', sid: 'sid', iat_ms: Date.now() };

    it('a token signed with the clinic secret but audience "platform" opens neither realm', async () => {
      const forged = jwt.sign(
        { ...claims, id: claims.sub, organization_id: 'x', branch_id: 'y', email: 'a@b.c', roles: [] },
        env.JWT_SECRET,
        { algorithm: 'HS256', audience: 'platform', issuer: 'clinic-platform' }
      );
      expect((await request(app).get(`${PLATFORM_API}/auth/me`).set(platformBearer(forged))).status).toBe(401);
      expect((await request(app).get('/api/v1/patients').set(platformBearer(forged))).status).toBe(401);
    });

    it('a token signed with the platform secret but no audience, or another one, is refused by the platform realm', async () => {
      const noAudience = jwt.sign(claims, platformSecret(), { algorithm: 'HS256', issuer: 'clinic-platform' });
      const tenant = jwt.sign(claims, platformSecret(), { algorithm: 'HS256', issuer: 'clinic-platform', audience: 'tenant' });
      const wrongIssuer = jwt.sign(claims, platformSecret(), { algorithm: 'HS256', issuer: 'someone', audience: 'platform' });
      for (const token of [noAudience, tenant, wrongIssuer]) {
        expect((await request(app).get(`${PLATFORM_API}/auth/me`).set(platformBearer(token))).status).toBe(401);
      }
    });

    it('refuses an unsigned (alg none) token and a tampered one', async () => {
      const header = Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url');
      const payload = Buffer.from(JSON.stringify({ ...claims, aud: 'platform', iss: 'clinic-platform' })).toString('base64url');
      const none = `${header}.${payload}.`;
      expect((await request(app).get(`${PLATFORM_API}/auth/me`).set(platformBearer(none))).status).toBe(401);
      const tampered = `${platformToken.slice(0, -2)}xx`;
      expect((await request(app).get(`${PLATFORM_API}/auth/me`).set(platformBearer(tampered))).status).toBe(401);
    });
  });

  it('a platform route with no token at all is 401', async () => {
    expect((await request(app).get(`${PLATFORM_API}/auth/me`)).status).toBe(401);
  });
});
