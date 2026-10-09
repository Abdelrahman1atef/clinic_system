import express from 'express';
import request from 'supertest';
import app from '../../src/app';
import i18next, { i18nMiddleware } from '../../src/config/i18n';
import { notFoundHandler, errorHandler } from '../../src/middleware/error.middleware';
import type { Request, Response } from 'express';
import { loopbackOnly, mountDevRoutes } from '../../src/modules/dev/dev.routes';
import type { DevRouteConfig } from '../../src/modules/dev/dev.constants';
import { msg } from '../setup/i18n';
import { disconnectDb } from '../setup/db';

const USERS = '/api/v1/dev/quick-login/users';
const LOGIN = '/api/v1/dev/quick-login';
const SOME_ID = '00000000-0000-4000-8000-000000000000';

const notFoundEnvelope = { status: 'error', message: msg('errors.route_not_found') };

/** A bare app built like app.ts (i18n, JSON body, 404 + error handlers) with the dev routes offered under `config`. */
const appWith = (config: DevRouteConfig) => {
  const bare = express();
  bare.use(i18nMiddleware.handle(i18next));
  bare.use(express.json());
  const mounted = mountDevRoutes(bare, config);
  bare.use(notFoundHandler);
  bare.use(errorHandler);
  return { bare, mounted };
};

describe('dev quick login — never reachable outside development', () => {
  afterAll(disconnectDb);

  it('the real app (NODE_ENV=test) answers 404 on both routes, whatever server/.env sets DEV_QUICK_LOGIN to', async () => {
    const list = await request(app).get(USERS);
    expect(list.status).toBe(404);
    expect(list.body).toMatchObject(notFoundEnvelope);

    const login = await request(app).post(LOGIN).send({ user_id: SOME_ID });
    expect(login.status).toBe(404);
    expect(login.body).toMatchObject(notFoundEnvelope);
  });

  it.each<[string | undefined, boolean]>([
    ['production', true],
    ['test', true],
    [undefined, true],
    ['development', false],
  ])('NODE_ENV=%p with DEV_QUICK_LOGIN=%p mounts nothing (404)', async (NODE_ENV, DEV_QUICK_LOGIN) => {
    const { bare, mounted } = appWith({ NODE_ENV, DEV_QUICK_LOGIN });
    expect(mounted).toBe(false);

    const list = await request(bare).get(USERS);
    expect(list.status).toBe(404);
    expect(list.body).toMatchObject(notFoundEnvelope);

    const login = await request(bare).post(LOGIN).send({ user_id: SOME_ID });
    expect(login.status).toBe(404);
    expect(login.body).toMatchObject(notFoundEnvelope);
  });

  it('NODE_ENV=development with DEV_QUICK_LOGIN=true mounts the routes (the body is validated before any lookup)', async () => {
    const { bare, mounted } = appWith({ NODE_ENV: 'development', DEV_QUICK_LOGIN: true });
    expect(mounted).toBe(true);

    const missing = await request(bare).post(LOGIN).send({});
    expect(missing.status).toBe(400);
    expect(missing.body.message).toBe(msg('errors.validation_error'));
    expect((missing.body.error as { field: string }[]).map((e) => e.field)).toEqual(['user_id']);

    const malformed = await request(bare).post(LOGIN).send({ user_id: 'not-a-uuid' });
    expect(malformed.status).toBe(400);
    expect((malformed.body.error as { field: string }[]).map((e) => e.field)).toEqual(['user_id']);
  });

  it('even when mounted, answers only this machine: a request from another address on the network gets the 404', () => {
    const answer = (remoteAddress: string) => {
      let passed = false;
      let status = 0;
      const res = { status: (s: number) => ((status = s), res), json: () => res, req: {} } as unknown as Response;
      loopbackOnly({ socket: { remoteAddress } } as Request, res, () => (passed = true));
      return { passed, status };
    };
    for (const local of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) expect(answer(local)).toEqual({ passed: true, status: 0 });
    for (const lan of ['192.168.1.20', '::ffff:10.0.0.5', '']) expect(answer(lan)).toEqual({ passed: false, status: 404 });
  });
});
