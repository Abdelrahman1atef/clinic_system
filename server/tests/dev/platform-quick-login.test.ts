import express from 'express';
import request from 'supertest';
import app from '../../src/app';
import i18next, { i18nMiddleware } from '../../src/config/i18n';
import { notFoundHandler, errorHandler } from '../../src/middleware/error.middleware';
import { mountDevRoutes } from '../../src/modules/dev/dev.routes';
import type { DevRouteConfig } from '../../src/modules/dev/dev.constants';
import { resetDb, disconnectDb } from '../setup/db';
import { PLATFORM_API, createAdmin, platformBearer } from '../setup/platform';
import { hasStepUp } from '../../src/modules/platform-auth/platform-auth.repository';

/** 027 T104: the console's one-click development sign-in — absent everywhere except NODE_ENV=development + DEV_QUICK_LOGIN. */
const URL = '/api/v1/dev/platform-quick-login';

const appWith = (config: DevRouteConfig) => {
  const bare = express();
  bare.use(i18nMiddleware.handle(i18next));
  bare.use(express.json());
  const mounted = mountDevRoutes(bare, config);
  bare.use(notFoundHandler);
  bare.use(errorHandler);
  return { bare, mounted };
};

beforeAll(resetDb);
afterAll(disconnectDb);

describe('platform dev quick login', () => {
  it('the real app (NODE_ENV=test) answers 404 on both routes', async () => {
    expect((await request(app).get(URL)).status).toBe(404);
    expect((await request(app).post(URL).send({})).status).toBe(404);
  });

  it.each<[string | undefined, boolean]>([['production', true], ['test', true], [undefined, true], ['development', false]])(
    'NODE_ENV=%p with DEV_QUICK_LOGIN=%p mounts nothing',
    async (NODE_ENV, DEV_QUICK_LOGIN) => {
      const { bare, mounted } = appWith({ NODE_ENV, DEV_QUICK_LOGIN });
      expect(mounted).toBe(false);
      expect((await request(bare).post(URL).send({})).status).toBe(404);
    }
  );

  it('in development: signs the oldest active owner in without a password or code, with step-up granted', async () => {
    const { bare, mounted } = appWith({ NODE_ENV: 'development', DEV_QUICK_LOGIN: true });
    expect(mounted).toBe(true);
    expect((await request(bare).get(URL)).status).toBe(404); // no owner yet
    expect((await request(bare).post(URL).send({})).status).toBe(404);

    const owner = await createAdmin({ role: 'platform_owner' });
    await createAdmin({ role: 'platform_viewer' });
    const peek = await request(bare).get(URL);
    expect(peek.status).toBe(200);
    expect(peek.body.data.admin.email).toBe(owner.email);

    const res = await request(bare).post(URL).send({});
    expect(res.status).toBe(200);
    expect(res.body.data.admin).toMatchObject({ email: owner.email, role: 'platform_owner' });
    expect(JSON.stringify(res.body)).not.toMatch(/refresh/i);
    expect((res.headers['set-cookie'] as unknown as string[]).some((c) => c.startsWith('clinic_prt=') && /HttpOnly/i.test(c))).toBe(true);

    // The session is a real one: the platform API accepts it, and a risky action needs no code.
    const overview = await request(app).get(`${PLATFORM_API}/overview`).set(platformBearer(res.body.data.access_token));
    expect(overview.status).toBe(200);
    const claims = JSON.parse(Buffer.from(res.body.data.access_token.split('.')[1], 'base64url').toString());
    expect(await hasStepUp(claims.sid)).toBe(true);
  });
});
