import express from 'express';
import request from 'supertest';
import app from '../../src/app';
import i18next, { i18nMiddleware } from '../../src/config/i18n';
import redisClient from '../../src/config/redis';
import { notFoundHandler, errorHandler } from '../../src/middleware/error.middleware';
import { isDevClockEnabled, DEV_CLOCK_REDIS_KEY } from '../../src/modules/dev/dev.constants';
import { setClockDate } from '../../src/modules/dev/dev.clock';
import { mountDevClockRoutes } from '../../src/modules/dev/dev.routes';
import { devClockOffset, uninstallDevClock } from '../../src/shared/dev-clock';
import { env } from '../../src/config/env';
import { disconnectDb } from '../setup/db';

const URL = '/api/v1/dev/clock';
const SAME_SITE = { Origin: env.CLIENT_URL, 'X-Requested-With': 'clinic-web' };

const appWith = (config: { NODE_ENV: string | undefined; DEV_TIME_TRAVEL: boolean }) => {
  const bare = express();
  bare.use(i18nMiddleware.handle(i18next));
  bare.use(express.json());
  const mounted = mountDevClockRoutes(bare, config);
  bare.use(notFoundHandler);
  bare.use(errorHandler);
  return { bare, mounted };
};

const DEV = { NODE_ENV: 'development', DEV_TIME_TRAVEL: true };

describe('dev clock — mount guard', () => {
  it.each([
    ['production', true],
    ['test', true],
    [undefined, true],
    ['Development', true],
    ['development', false],
  ] as const)('NODE_ENV=%p with DEV_TIME_TRAVEL=%p is disabled', (NODE_ENV, DEV_TIME_TRAVEL) => {
    expect(isDevClockEnabled({ NODE_ENV, DEV_TIME_TRAVEL })).toBe(false);
  });

  it('is enabled only for development with the flag', () => {
    expect(isDevClockEnabled(DEV)).toBe(true);
  });

  it('the real app (NODE_ENV=test) answers 404 and Date stays real', async () => {
    const res = await request(app).get(URL);
    expect(res.status).toBe(404);
    expect(devClockOffset()).toBe(0);
  });

  it('a disabled config mounts nothing', async () => {
    const { bare, mounted } = appWith({ NODE_ENV: 'production', DEV_TIME_TRAVEL: true });
    expect(mounted).toBe(false);
    expect((await request(bare).get(URL).set(SAME_SITE)).status).toBe(404);
  });
});

describe('dev clock — routes', () => {
  const RealDate = globalThis.Date;
  afterEach(async () => {
    uninstallDevClock();
    await redisClient.del(DEV_CLOCK_REDIS_KEY);
  });
  afterAll(async () => {
    await redisClient.del(DEV_CLOCK_REDIS_KEY);
    await disconnectDb();
  });

  it('refuses a request that is not same-site (403)', async () => {
    const { bare } = appWith(DEV);
    expect((await request(bare).get(URL)).status).toBe(403);
  });

  it('GET answers offset 0 by default', async () => {
    const { bare } = appWith(DEV);
    const res = await request(bare).get(URL).set(SAME_SITE);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ offset_ms: 0 });
    expect(typeof res.body.data.now).toBe('string');
    expect(res.body.data.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('PUT { date } keeps the time of day, stores the offset in Redis and shifts Date', async () => {
    const { bare } = appWith(DEV);
    const res = await request(bare).put(URL).set(SAME_SITE).send({ date: '2030-05-17' });
    expect(res.status).toBe(200);
    expect(res.body.data.today).toBe('2030-05-17');
    expect(Number(await redisClient.get(DEV_CLOCK_REDIS_KEY))).toBe(res.body.data.offset_ms);
    expect(new Date().getFullYear()).toBe(2030);
    expect(globalThis.Date).not.toBe(RealDate);
  });

  // Pinned wall clock, not the real one: 23:30 local on 9 November (standard time) moved to 17 May 2030 (daylight time) in a zone that has both. The old
  // "now plus a whole number of days" offset was an hour off here, so the last local hour of the day became the next date - and it fails on the old code
  // whatever time of day the suite runs (the case above failed only in the 23:00 hour).
  it('PUT { date } keeps the local time of day across a daylight-saving change (23:30 in New York)', async () => {
    const previousZone = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      const realNow = new Date(2026, 10, 9, 23, 30, 0, 0);
      const state = await setClockDate('2030-05-17', realNow);
      expect(state.offset_ms).toBe(new Date(2030, 4, 17, 23, 30, 0, 0).getTime() - realNow.getTime());
      expect(state.offset_ms % 86_400_000).not.toBe(0); // the daylight-saving hour is in it
    } finally {
      if (previousZone === undefined) delete process.env.TZ;
      else process.env.TZ = previousZone;
    }
  });

  it('PUT { offset_ms } sets the offset directly', async () => {
    const { bare } = appWith(DEV);
    const res = await request(bare).put(URL).set(SAME_SITE).send({ offset_ms: 86_400_000 });
    expect(res.status).toBe(200);
    expect(res.body.data.offset_ms).toBe(86_400_000);
  });

  it.each([{}, { date: 'tomorrow' }, { date: '2030-02-31' }, { offset_ms: 'x' }, { date: '2030-05-17', offset_ms: 5 }])(
    'PUT %j is a 400',
    async (body) => {
      const { bare } = appWith(DEV);
      expect((await request(bare).put(URL).set(SAME_SITE).send(body)).status).toBe(400);
    },
  );

  it('DELETE resets to real time', async () => {
    const { bare } = appWith(DEV);
    await request(bare).put(URL).set(SAME_SITE).send({ date: '2030-05-17' });
    const res = await request(bare).delete(URL).set(SAME_SITE);
    expect(res.status).toBe(200);
    expect(res.body.data.offset_ms).toBe(0);
    expect(globalThis.Date).toBe(RealDate);
    expect(await redisClient.get(DEV_CLOCK_REDIS_KEY)).toBeNull();
  });
});
