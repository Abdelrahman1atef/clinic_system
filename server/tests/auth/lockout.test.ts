import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, SeededContext, ADMIN_PASSWORD } from '../setup/auth';
import { msg, msgWith } from '../setup/i18n';
import * as authRepository from '../../src/modules/auth/auth.repository';
import { env } from '../../src/config/env';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';

const login = (email: string, password: string) => request(app).post('/api/v1/auth/login').send({ email, password });

/** Spec §6 rule 8 (US2): 5 consecutive failures lock the account for 15 minutes. */
describe('login lockout', () => {
  let ctx: SeededContext;

  afterEach(() => setLimitOverride('signin', undefined));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('locks after five failures, refuses the right password while locked, and unlocks when the lock expires', async () => {
    const user = await createUserWithRoles(app, ctx, ['receptionist']);
    for (let i = 1; i < env.LOGIN_MAX_FAILURES; i++) {
      const res = await login(user.email, 'wrong-password');
      expect(res.status).toBe(401);
      expect(res.body.message).toBe(msg('errors.invalid_credentials'));
    }
    const fifth = await login(user.email, 'wrong-password');
    expect(fifth.status).toBe(401);

    const locked = await login(user.email, ADMIN_PASSWORD);
    expect(locked.status).toBe(423);
    expect(locked.body.message).toBe(msgWith('errors.account_locked', { minutes: env.LOGIN_LOCK_MINUTES }));

    const arabic = await request(app).post('/api/v1/auth/login').set('Accept-Language', 'ar').send({ email: user.email, password: ADMIN_PASSWORD });
    expect(arabic.status).toBe(423);
    expect(arabic.body.message).toBe(msgWith('errors.account_locked', { minutes: env.LOGIN_LOCK_MINUTES }, 'ar'));

    // Simulate the 15 minutes passing.
    await authRepository.clearLoginFailures(user.userId);
    expect((await login(user.email, ADMIN_PASSWORD)).status).toBe(200);
  });

  it('a successful login resets the failure counter', async () => {
    const user = await createUserWithRoles(app, ctx, ['doctor']);
    for (let i = 0; i < 3; i++) await login(user.email, 'wrong');
    expect((await login(user.email, ADMIN_PASSWORD)).status).toBe(200);
    for (let i = 0; i < 3; i++) await login(user.email, 'wrong');
    // 3 + 3 would have locked without the reset
    expect((await login(user.email, ADMIN_PASSWORD)).status).toBe(200);
  });

  it('D13: an unknown e-mail locks exactly like a known one - nothing tells the two apart', async () => {
    setLimitOverride('signin', 1000);
    const known = await createUserWithRoles(app, ctx, ['doctor']);
    const shape = async (email: string) => {
      const seen: number[] = [];
      for (let i = 0; i < env.LOGIN_MAX_FAILURES + 2; i += 1) {
        const res = await login(email, 'whatever');
        seen.push(res.status);
        if (res.status === 423) expect(res.body.message).toBe(msgWith('errors.account_locked', { minutes: env.LOGIN_LOCK_MINUTES }));
      }
      return seen;
    };
    expect(await shape('ghost@test.clinic')).toEqual(await shape(known.email));
  });
});
