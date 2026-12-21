import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, SeededContext, ADMIN_EMAIL, ADMIN_PASSWORD } from '../setup/auth';
import { msg } from '../setup/i18n';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import redis from '../../src/config/redis';

/** 026 (R8, D5, FR-007): per-address limits, lowered through the test-only override so the suite stays fast. */
describe('rate limits (R8, D5, FR-007)', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterEach(() => {
    setLimitOverride('signin', undefined);
    setLimitOverride('forgot', undefined);
    setLimitOverride('forgot-email', undefined);
    setLimitOverride('reset', undefined);
    setLimitOverride('refresh', undefined);
    setLimitOverride('api', undefined);
  });
  afterAll(disconnectDb);

  it('sign-in counts failures only — successful sign-ins never count towards the address limit', async () => {
    setLimitOverride('signin', 20);
    await redis.flushdb();
    // Every account this test needs is created *before* any failed attempt, so the limit check (which refuses by
    // address regardless of whether this particular attempt would succeed) never blocks the setup itself. One at a
    // time: an attempt holds a slot of the address bucket while it runs (audit AUD-22), so more than 20 sign-ins in
    // flight at once would be refused even though every one of them succeeds.
    const createDoctors = async (count: number) => {
      const users: Awaited<ReturnType<typeof createUserWithRoles>>[] = [];
      for (let i = 0; i < count; i++) users.push(await createUserWithRoles(app, ctx, ['doctor']));
      return users;
    };
    const successUsers = await createDoctors(25);
    const failureUsers = await createDoctors(20);
    const extraUser = await createUserWithRoles(app, ctx, ['doctor']);

    // 25 successful sign-ins from the same address all pass.
    for (const user of successUsers) {
      const res = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: ADMIN_PASSWORD });
      expect(res.status).toBe(200);
    }

    // 20 failed sign-ins (spread across different accounts so the per-account lockout never trips) pass; the 21st is refused.
    for (const user of failureUsers) {
      const res = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: 'wrong-Pass1' });
      expect(res.status).toBe(401);
    }
    const refused = await request(app).post('/api/v1/auth/login').send({ email: extraUser.email, password: 'wrong-Pass1' });
    expect(refused.status).toBe(429);
    expect(refused.headers['retry-after']).toBeDefined();
    expect(refused.body.error.retry_after_seconds).toBeGreaterThan(0);
    expect(refused.body.message).toMatch(/\d+/);
    expect(refused.body.message).toBe(msg('errors.too_many_attempts').replace('{{minutes}}', refused.body.message.match(/\d+/)![0]));

    // Even the *correct* password for yet another account is refused once the address is over the limit.
    const refusedGood = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(refusedGood.status).toBe(429);
  });

  it('refuses the 11th forgot-password request from one address within an hour', async () => {
    setLimitOverride('forgot', 10);
    await redis.flushdb();
    for (let i = 0; i < 10; i++) {
      const res = await request(app).post('/api/v1/auth/forgot-password').send({ email: `nobody${i}@test.clinic` });
      expect(res.status).toBe(200);
    }
    const refused = await request(app).post('/api/v1/auth/forgot-password').send({ email: 'nobody-last@test.clinic' });
    expect(refused.status).toBe(429);
  });

  it('refuses forgot-password by e-mail even from different addresses (keyed by a hash, not the raw address)', async () => {
    setLimitOverride('forgot-email', 3);
    await redis.flushdb();
    for (let i = 0; i < 3; i++) {
      expect((await request(app).post('/api/v1/auth/forgot-password').send({ email: 'same@test.clinic' })).status).toBe(200);
    }
    expect((await request(app).post('/api/v1/auth/forgot-password').send({ email: 'same@test.clinic' })).status).toBe(429);
  });

  it('refuses the 11th reset-password request from one address within an hour', async () => {
    setLimitOverride('reset', 10);
    await redis.flushdb();
    for (let i = 0; i < 10; i++) {
      const res = await request(app).post('/api/v1/auth/reset-password').send({ token: 'nope', newPassword: 'Strong-Pass1' });
      expect(res.status).toBe(400);
    }
    const refused = await request(app).post('/api/v1/auth/reset-password').send({ token: 'nope', newPassword: 'Strong-Pass1' });
    expect(refused.status).toBe(429);
  });

  it('sign-in still answers when Redis is down, and never says the service is unavailable', async () => {
    // #257: this used to assert 503. A cache that cannot answer must not make signing in impossible - the per-instance fallback keeps a limit, and the refusal
    // when it bites says the limiter is degraded rather than that the clinic is down.
    const spy = jest.spyOn(redis, 'get').mockRejectedValue(new Error('ECONNREFUSED'));
    const multi = jest.spyOn(redis, 'multi').mockImplementation(() => {
      throw new Error('ECONNREFUSED');
    });
    try {
      // A refusal is the case this rule is about: a wrong password with the cache down must still be a refusal, not a login outage. A *correct* password with
      // the cache down is a different rule and answers 503 on purpose - "never hand out a session we cannot revoke" (auth.service.ts:136) - so this asks the
      // question that has an answer here, and the restore happens in a `finally` so a red cannot poison the rest of the shard.
      const refused = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: 'Not-The-Password-1' });
      expect(refused.status).not.toBe(503);
      expect(JSON.stringify(refused.body)).not.toContain('service_unavailable');
      expect(refused.status).toBe(401);
    } finally {
      multi.mockRestore();
      spy.mockRestore();
    }
  });

  it('the general api bucket fails open when Redis is down (an unrelated 401 still answers, not 503)', async () => {
    const spy = jest.spyOn(redis, 'multi').mockImplementation(() => {
      throw new Error('ECONNREFUSED');
    });
    const res = await request(app).get('/api/v1/patients');
    expect(res.status).toBe(401);
    spy.mockRestore();
  });
});
