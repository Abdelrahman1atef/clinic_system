import express from 'express';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, ADMIN_EMAIL, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { createStaff, enrolFactor } from '../setup/mfa';
import { mountDevRoutes } from '../../src/modules/dev/dev.routes';
import i18next, { i18nMiddleware } from '../../src/config/i18n';
import { errorHandler } from '../../src/middleware/error.middleware';
import { env } from '../../src/config/env';
import { msg } from '../setup/i18n';
import { issueChallenge } from '../../src/shared/challenge';

/**
 * Owner request 2026-10-24: in development the authenticator set-up step can be skipped (*Skip for now*). The route lives on the
 * dev router — mounted only with NODE_ENV=development and DEV_QUICK_LOGIN, answering loopback only — so nothing changes anywhere else.
 *
 * Since the owner's decision of 2026-12-24 no profile asks for a factor, so no sign-in reaches the set-up step and this route is no longer needed for
 * anything. It is kept, and still exercised, because the decision is one line to reverse: the challenges below are minted directly rather than taken
 * from a sign-in, which is the only thing that changed.
 */
const SKIP = '/api/v1/dev/skip-factor-setup';
const setEnforcement = (value: boolean) => Object.assign(env as unknown as Record<string, boolean>, { MFA_ENFORCE_PRIVILEGED: value });
const hasCookie = (res: { headers: Record<string, unknown> }) => ((res.headers['set-cookie'] as string[] | undefined) ?? []).some((c) => c.startsWith('clinic_rt='));

/** The real app behind the dev routes, as `npm run dev` with DEV_QUICK_LOGIN=true serves it. */
const devApp = () => {
  const bare = express();
  bare.use(i18nMiddleware.handle(i18next));
  bare.use(express.json());
  expect(mountDevRoutes(bare, { NODE_ENV: 'development', DEV_QUICK_LOGIN: true })).toBe(true);
  bare.use(app);
  bare.use(errorHandler);
  return bare;
};

describe('development: skip the authenticator set-up step', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);
  beforeEach(() => setEnforcement(true));
  afterEach(() => setEnforcement(false));

  const setupChallenge = async (server: express.Express) => {
    const res = await request(server).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(res.status).toBe(200);
    // The product no longer asks: the password alone opens the session, and the set-up step this route exists to skip is never reached.
    expect(res.body.data.challenge).toBeUndefined();
    expect(res.body.data.token).toEqual(expect.any(String));
    const admin = await prisma.user.findFirstOrThrow({ where: { organization_id: ctx.organizationId, email: ADMIN_EMAIL } });
    return issueChallenge('clinic', { user_id: admin.id, organization_id: ctx.organizationId, purpose: 'factor_setup' });
  };

  it('signs the person in without a factor (cookie session); the challenge is spent; they are asked again next time', async () => {
    const server = devApp();
    const token = await setupChallenge(server);
    const skipped = await request(server).post(SKIP).send({ challenge_token: token });
    expect(skipped.status).toBe(200);
    expect(skipped.body.data.token).toEqual(expect.any(String));
    expect(hasCookie(skipped)).toBe(true);
    const identity = await prisma.identity.findFirstOrThrow({ where: { email: ADMIN_EMAIL } });
    expect(identity.mfa_enrolled_at).toBeNull();

    expect((await request(server).post(SKIP).send({ challenge_token: token })).status).toBe(401);
    await setupChallenge(server);
  });

  it('refuses a code challenge (a person who already has a factor) and a missing token', async () => {
    const server = devApp();
    const staff = await createStaff(ctx, ['doctor']);
    await enrolFactor(staff.userId);
    const login = await request(server).post('/api/v1/auth/login').send({ email: staff.email, password: ADMIN_PASSWORD });
    expect(login.body.data.challenge).toBeUndefined();
    const token = await issueChallenge('clinic', { user_id: staff.userId, organization_id: ctx.organizationId, purpose: 'code' });
    const refused = await request(server).post(SKIP).send({ challenge_token: token });
    expect(refused.status).toBe(401);
    expect(refused.body.message).toBe(msg('errors.challenge_invalid'));
    expect((await request(server).post(SKIP).send({})).status).toBe(400);
  });

  it('does not exist in the real app (NODE_ENV=test), as in production', async () => {
    const res = await request(app).post(SKIP).send({ challenge_token: 'anything' });
    expect(res.status).toBe(404);
  });
});
