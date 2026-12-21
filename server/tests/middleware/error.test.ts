import express from 'express';
import request from 'supertest';
import i18next, { i18nMiddleware } from '../../src/config/i18n';
import { errorHandler, notFoundHandler } from '../../src/middleware/error.middleware';
import { AppError } from '../../src/shared/errors';
import { msg } from '../setup/i18n';

/**
 * Builds a throwaway app around the real error handler so behaviour can be
 * checked per NODE_ENV without a database.
 */
const buildApp = () => {
  const app = express();
  app.use(i18nMiddleware.handle(i18next));
  app.use(express.json());
  app.get('/boom', () => {
    throw new Error('boom');
  });
  app.get('/app-error', () => {
    throw new AppError(409, 'errors.conflict', { hint: 'dup' });
  });
  app.post('/echo', (req, res, next) => {
    next(new AppError(200, 'messages.login_success'));
  });
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
};

const withEnv = async (value: string, fn: () => Promise<void>) => {
  const previous = process.env.NODE_ENV;
  const previousAppEnv = process.env.APP_ENV;
  const previousMfa = process.env.MFA_ENFORCE_PRIVILEGED;
  process.env.NODE_ENV = value;
  // Audit SEC-13: NODE_ENV=production now also demands production-strength secrets (the test env's JWT_SECRET is a known example). This test is
  // about what the error handler shows, not about those refusals (tests/config/env-production.test.ts), so it runs as the staging copy,
  // which is exempt from the strength checks but is still not development.
  if (value === 'production') process.env.APP_ENV = 'staging';
  // A developer's own server/.env sets DEV_QUICK_LOGIN (and may set DEV_TIME_TRAVEL); outside development the config refuses them at load, which would fail
  // this test for a reason that has nothing to do with the error handler (found by the Phase 6 retest on the owner's machine). CI has neither.
  const devSwitches = { DEV_QUICK_LOGIN: process.env.DEV_QUICK_LOGIN, DEV_TIME_TRAVEL: process.env.DEV_TIME_TRAVEL };
  if (value === 'production') {
    // 'false', not deleted: the config's dotenv load fills a missing variable from server/.env again, but never overrides one that is set
    process.env.DEV_QUICK_LOGIN = 'false';
    process.env.DEV_TIME_TRAVEL = 'false';
    // #360: and the second factor, which the harness sets false for the sign-in suites. A production-shaped environment states it, as a deployment does.
    process.env.MFA_ENFORCE_PRIVILEGED = 'true';
  }
  jest.resetModules();
  try {
    await fn();
  } finally {
    if (previousMfa === undefined) delete process.env.MFA_ENFORCE_PRIVILEGED;
    else process.env.MFA_ENFORCE_PRIVILEGED = previousMfa;
    process.env.NODE_ENV = previous;
    if (previousAppEnv === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = previousAppEnv;
    for (const [name, saved] of Object.entries(devSwitches)) {
      if (saved === undefined) delete process.env[name];
      else process.env[name] = saved;
    }
    jest.resetModules();
  }
};

describe('global error handling (FR-006, FR-009)', () => {
  it('hides internals in production', async () => {
    await withEnv('production', async () => {
      const { errorHandler: prodHandler } = await import('../../src/middleware/error.middleware');
      const app = express();
      app.get('/boom', () => {
        throw new Error('boom');
      });
      app.use(prodHandler);
      const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const res = await request(app).get('/boom');
      spy.mockRestore();
      expect(res.status).toBe(500);
      expect(res.body.status).toBe('error');
      expect(res.body.message).toBe('errors.internal_server_error'); // no i18n middleware on this bare app → key
      expect(res.body).not.toHaveProperty('error');
    });
  });

  it('includes the stack in development', async () => {
    await withEnv('development', async () => {
      const { errorHandler: devHandler } = await import('../../src/middleware/error.middleware');
      const app = express();
      app.get('/boom', () => {
        throw new Error('boom');
      });
      app.use(devHandler);
      const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const res = await request(app).get('/boom');
      spy.mockRestore();
      expect(res.status).toBe(500);
      expect(typeof res.body.error).toBe('string');
      expect(res.body.error).toContain('boom');
    });
  });

  it('renders AppError with its status, localised key and details', async () => {
    const res = await request(buildApp()).get('/app-error').set('Accept-Language', 'ar');
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ status: 'error', message: msg('errors.conflict', 'ar'), error: { hint: 'dup' } });
  });

  it('maps malformed JSON bodies to 400 errors.invalid_json', async () => {
    const res = await request(buildApp())
      .post('/echo')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ status: 'error', message: msg('errors.invalid_json') });
  });

  it('answers unknown routes with the 404 envelope', async () => {
    const res = await request(buildApp()).get('/does/not/exist');
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ status: 'error', message: msg('errors.route_not_found') });
  });
});
