import { execFileSync } from 'child_process';
import path from 'path';
import express from 'express';
import request from 'supertest';
import app from '../../src/app';
import i18next, { i18nMiddleware } from '../../src/config/i18n';
import redisClient from '../../src/config/redis';
import { notFoundHandler, errorHandler } from '../../src/middleware/error.middleware';
import { isDevClockEnabled, DEV_CLOCK_REDIS_KEY } from '../../src/modules/dev/dev.constants';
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

  // Pinned wall clock, not the real one: 23:30 on 9 November (standard time) moved to 17 May 2030 (daylight time) in a
  // zone that has both. The old "now plus a whole number of days" offset was an hour off here, so the last local hour of
  // the day became the next date.
  //
  // It runs in a child process with TZ in its environment, because a Jest worker gets a copied `process.env`: assigning
  // `process.env.TZ` inside a test never reaches the runtime, and the case then measured the machine's own zone instead
  // (it passed on a machine whose zone shifts and failed on a UTC runner, with no code change in between).
  it('PUT { date } keeps the local time of day across a daylight-saving change (23:30 in New York)', () => {
    const fixture = path.join(__dirname, 'dst-clock-child.ts');
    const out = execFileSync('npx', ['--no-install', 'tsx', fixture], {
      cwd: path.resolve(__dirname, '../..'),
      encoding: 'utf8',
      // The child's zone, not the host's: whatever TZ this process has, the child resolves in New York. REDIS_* are
      // inherited, because tests/setup/env.ts has already put .env.test's values in this process's environment.
      env: { ...process.env, TZ: 'America/New_York', NODE_ENV: 'test' },
      shell: process.platform === 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    // The child's own log lines go to stderr; the last line on stdout is the JSON it prints.
    const state = JSON.parse(out.trim().split('\n').pop() as string) as {
      offset_ms: number; zone: string; shifted_day: string; shifted_hours: number; shifted_minutes: number;
    };

    // 23:30 EST on 2026-11-09 is 04:30Z; 23:30 EDT on 2030-05-17 is 03:30Z the next day. The hour between them is the
    // daylight-saving hour, and it is in the offset only if the zone the runtime used has a transition.
    const DAY = 86_400_000;
    const expected = Date.parse('2030-05-18T03:30:00Z') - Date.parse('2026-11-10T04:30:00Z');
    expect(state.offset_ms).toBe(expected);
    // One hour short of a whole number of days: the daylight-saving hour is in the offset. "Now plus N days" would land
    // exactly on 0 and put the last local hour of the day on the next date.
    expect(state.offset_ms % DAY).toBe(DAY - 3_600_000);
    // The pinned instant lands on the target date at the same wall clock: this is what the last local hour of the day
    // turning into the next date looked like.
    expect(state.zone).toBe('America/New_York');
    expect(state.shifted_day).toBe('2030-05-17');
    expect(state.shifted_hours).toBe(23);
    expect(state.shifted_minutes).toBe(30);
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
