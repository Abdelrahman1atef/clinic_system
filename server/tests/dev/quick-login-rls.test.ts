import express from 'express';
import request from 'supertest';
import i18next, { i18nMiddleware } from '../../src/config/i18n';
import { notFoundHandler, errorHandler } from '../../src/middleware/error.middleware';
import { mountDevRoutes } from '../../src/modules/dev/dev.routes';
import { resetDb, disconnectDb } from '../setup/db';
import { ADMIN_EMAIL, seedOrgBranchAdmin } from '../setup/auth';

/**
 * The development quick sign-in runs before any organisation is known, like a typed sign-in's e-mail look-up. Since
 * 028 the API connects as `clinic_app` under row-level security, so its look-ups must go through the audited bypass
 * client — through the application client they see no user at all (an empty list, a "user not found" sign-in).
 */
const bare = express();
bare.use(i18nMiddleware.handle(i18next));
bare.use(express.json());
mountDevRoutes(bare, { NODE_ENV: 'development', DEV_QUICK_LOGIN: true });
bare.use(notFoundHandler);
bare.use(errorHandler);

let userId: string;

beforeAll(async () => {
  await resetDb();
  ({ userId } = await seedOrgBranchAdmin());
});

afterAll(disconnectDb);

describe('dev quick sign-in under row-level security', () => {
  it('lists the active accounts of every organisation', async () => {
    const res = await request(bare).get('/api/v1/dev/quick-login/users');
    expect(res.status).toBe(200);
    expect((res.body.data as { email: string }[]).map((u) => u.email)).toContain(ADMIN_EMAIL);
  });

  it('signs a listed account in', async () => {
    const res = await request(bare).post('/api/v1/dev/quick-login').send({ user_id: userId });
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe(ADMIN_EMAIL);
  });
});
