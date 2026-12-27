export {};

import express from 'express';
import request from 'supertest';

/**
 * #921: one refusal sentence for every bucket.
 *
 * Every limiter used to answer `errors.too_many_attempts` - "too many attempts, try again in N minutes" - whatever it was limiting. On a page a
 * person is working in that reads as "your password is being throttled", which is both wrong and alarming: the operator on 2026-12-27 saw it over
 * the Patients list, mid-session, and concluded the product was now blocking him for having tried three sign-ins.
 *
 * The bucket now names its own sentence, and the refusal carries the seconds as well as the rounded minutes: a three-second wait used to read
 * "try again in 1 minutes".
 */
jest.mock('../../src/shared/rate-limit', () => ({
  __esModule: true,
  hitWindow: () => Promise.resolve({ allowed: false, resetSeconds: 3, count: 99, resetAt: Date.now() + 3000 }),
  peekWindow: () => Promise.resolve({ allowed: false, resetSeconds: 3, count: 99, resetAt: Date.now() + 3000 }),
  releaseWindow: () => Promise.resolve(),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { rateLimit } = require('../../src/middleware/rate-limit.middleware') as typeof import('../../src/middleware/rate-limit.middleware');

/** The catalogue's translator, recorded: the key and the parameters the refusal was written with. */
const appWith = (messageKey?: string) => {
  const app = express();
  app.use((req, _res, next) => {
    (req as unknown as { t: (key: string, opts: Record<string, unknown>) => string }).t = (key, opts) =>
      `${key}|${JSON.stringify(opts)}`;
    next();
  });
  app.use(
    rateLimit({
      bucket: 'api-test',
      limit: 1,
      windowSeconds: 60,
      key: () => 'the-address',
      failOpen: true,
      ...(messageKey ? { messageKey } : {}),
    }),
  );
  app.get('/anything', (_req, res) => res.json({ ok: true }));
  return app;
};

const messageOf = async (app: express.Express): Promise<string> => {
  const res = await request(app).get('/anything');
  expect(res.status).toBe(429);
  return String(res.body.message);
};

describe('a rate-limit refusal says which limiter refused (#921)', () => {
  it('keeps the credential sentence for a bucket that guards a credential', async () => {
    expect(await messageOf(appWith())).toContain('errors.too_many_attempts|');
  });

  it('lets a bucket name its own sentence', async () => {
    expect(await messageOf(appWith('errors.too_many_requests'))).toContain('errors.too_many_requests|');
  });

  it('carries the real number of seconds, not only the rounded-up minutes', async () => {
    const message = await messageOf(appWith('errors.session_refresh_limited'));
    // The window refused with three seconds to go. The old sentence said "1 minutes"; the message now receives both figures and the
    // non-credential sentences use the seconds.
    expect(message).toContain('"seconds":3');
    expect(message).toContain('"minutes":1');
  });

  it('still sends Retry-After, so a client can wait the window out', async () => {
    const res = await request(appWith('errors.too_many_requests')).get('/anything');
    expect(res.headers['retry-after']).toBe('3');
    expect(res.body.error).toEqual({ retry_after_seconds: 3 });
  });
});
