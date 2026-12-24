import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { createStaff, enrolFactor } from '../setup/mfa';
import { issueChallenge } from '../../src/shared/challenge';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { env } from '../../src/config/env';
import redis from '../../src/config/redis';

/**
 * Audit 2026-10-19 (AUD-22; spec §6 rule 8, 026 D5): the account lock-out and the per-address sign-in limit counted a
 * failure only *after* checking the guess, so every request of a parallel burst passed the "locked?" / "over the limit?"
 * check first — far more than five passwords (and, once a password is known, second-factor codes) were checked per
 * lock-out. Each guess now takes its slot before it is checked; the rest of a burst is refused unchecked.
 */
const BURST = 20;
const login = (email: string, password: string) => request(app).post('/api/v1/auth/login').send({ email, password });
const statuses = (responses: { status: number }[]) => responses.map((r) => r.status);
const count = (list: number[], status: number) => list.filter((s) => s === status).length;

describe('parallel sign-in guesses (audit AUD-22)', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  beforeEach(async () => {
    await redis.flushdb();
  });
  afterEach(() => setLimitOverride('signin', undefined));
  afterAll(disconnectDb);

  it('checks at most the lock-out number of passwords from a burst; the rest are refused as locked', async () => {
    setLimitOverride('signin', 1000);
    const staff = await createStaff(ctx, ['doctor']);
    const answers = statuses(await Promise.all(Array.from({ length: BURST }, () => login(staff.email, 'Wrong-Pass1'))));
    expect(count(answers, 401)).toBeLessThanOrEqual(env.LOGIN_MAX_FAILURES);
    expect(count(answers, 401) + count(answers, 423)).toBe(BURST);
    // Locked now — the right password too.
    expect((await login(staff.email, ADMIN_PASSWORD)).status).toBe(423);
  });

  it('a right password does not use up a guess: failures alone count towards the lock-out', async () => {
    setLimitOverride('signin', 1000);
    const staff = await createStaff(ctx, ['doctor']);
    for (let i = 0; i < env.LOGIN_MAX_FAILURES - 1; i += 1) expect((await login(staff.email, 'Wrong-Pass1')).status).toBe(401);
    expect((await login(staff.email, ADMIN_PASSWORD)).status).toBe(200);
    expect((await login(staff.email, 'Wrong-Pass1')).status).toBe(401); // the counter was cleared by the sign-in
  });

  it('checks at most the address limit of guesses from a burst across accounts; the rest answer 429', async () => {
    setLimitOverride('signin', 3);
    const answers = statuses(await Promise.all(Array.from({ length: 10 }, (_, i) => login(`nobody-${i}@test.clinic`, 'Wrong-Pass1'))));
    expect(count(answers, 401)).toBe(3);
    expect(count(answers, 429)).toBe(7);
  });

  it('checks at most the lock-out number of second-factor codes from a burst', async () => {
    setLimitOverride('signin', 1000);
    const staff = await createStaff(ctx, ['doctor']);
    await enrolFactor(staff.userId);
    const first = await login(staff.email, ADMIN_PASSWORD);
    // No challenge from a sign-in any more (owner's decision, 2026-12-24); the endpoint is still rate-limited, so the burst is aimed at a challenge
    // minted directly. That is the shape a reversal would put back in front of a person.
    expect(first.body.data.challenge).toBeUndefined();
    const token = await issueChallenge('clinic', { user_id: staff.userId, organization_id: ctx.organizationId, purpose: 'code' });
    const answers = statuses(
      await Promise.all(Array.from({ length: BURST }, () => request(app).post('/api/v1/auth/factor/verify').send({ challenge_token: token, code: '000000' })))
    );
    expect(count(answers, 401)).toBeLessThanOrEqual(env.LOGIN_MAX_FAILURES);
    expect(count(answers, 401) + count(answers, 423)).toBe(BURST);
  });
});
