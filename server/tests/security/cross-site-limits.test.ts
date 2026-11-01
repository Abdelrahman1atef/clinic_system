import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, sameSite, ADMIN_EMAIL } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import redis from '../../src/config/redis';

/**
 * Audit 2026-10-19 (A1-3; 026 R2, D5): the refresh limit counted requests before the cross-site check, and a sign-in
 * accepted an HTML form — so any page a staff member opened could post past either limit and lock the whole clinic
 * (one address behind its router) out of signing in and refreshing.
 */
describe('cross-site posts cannot use up the sign-in and refresh limits (audit A1-3)', () => {
  beforeAll(async () => {
    await resetDb();
    await seedOrgBranchAdmin();
  });
  beforeEach(async () => {
    await redis.flushdb();
  });
  afterEach(() => {
    setLimitOverride('refresh', undefined);
    setLimitOverride('signin', undefined);
  });
  afterAll(disconnectDb);

  it('refuses a sign-in sent as a form (415) without counting it', async () => {
    setLimitOverride('signin', 2);
    for (let i = 0; i < 3; i += 1) {
      const form = await request(app).post('/api/v1/auth/login').type('form').send({ email: ADMIN_EMAIL, password: 'Wrong-Pass1' });
      expect(form.status).toBe(415);
    }
    expect((await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: 'Wrong-Pass1' })).status).toBe(401);
  });

  // Audit SEC-03 (finish plan B1): login CSRF — these routes set the session cookie, so a form post from another site must not reach them.
  it.each([
    ['/api/v1/auth/reset-password', { token: 'x'.repeat(40), password: 'Another-Pass1' }],
    ['/api/v1/auth/factor/verify', { challenge_token: 'x', code: '123456' }],
    ['/api/v1/auth/factor/setup', { challenge_token: 'x' }],
    ['/api/v1/auth/factor/confirm', { challenge_token: 'x', code: '123456' }],
  ])('refuses %s sent as a form (415)', async (url, body) => {
    const form = await request(app).post(url).type('form').send(body);
    expect(form.status).toBe(415);
    const multipart = await request(app).post(url).field('code', '123456');
    expect(multipart.status).toBe(415);
  });

  it('refuses cross-site refreshes before they take a slot of the refresh limit', async () => {
    setLimitOverride('refresh', 2);
    for (let i = 0; i < 4; i += 1) {
      expect((await request(app).post('/api/v1/auth/refresh').set('Origin', 'https://evil.example')).status).toBe(403);
    }
    // The clinic's own refresh is still answered (401: no cookie here), not refused by the limit (429).
    expect((await request(app).post('/api/v1/auth/refresh').set(sameSite())).status).toBe(401);
  });
});
