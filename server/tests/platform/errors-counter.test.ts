import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { resetDb, disconnectDb } from '../setup/db';
import { countServerError, errorsLastHour } from '../../src/shared/platform-errors';
import { errorResponse } from '../../src/utils/response';

/**
 * 027 T059 (MVP v1.22 §25 P27): the console's "errors in the last hour" — one Redis key per UTC minute, summed over the
 * last 60; every server-error answer (5xx) is counted, other answers are not.
 */
beforeEach(resetDb);
afterAll(disconnectDb);

const settleCounters = () => new Promise((resolve) => setTimeout(resolve, 50));

/**
 * #371: the Owner typed an address with no account and got a 500 with a reference, because this counter ran inside `errorResponse` on a machine with no Redis
 * and the refusal came back as a rejection inside ioredis's pipeline. A counter may never be able to change an answer, so on the profile that has no Redis it
 * is not asked for at all - and this is the case that fails if that guard is ever removed.
 */
describe('the counter on a profile with no Redis', () => {
  it('is not asked for, and cannot change the answer a handler was given', async () => {
    const saved = { ...process.env };
    jest.resetModules();
    process.env.CACHE_STORE = 'none';
    try {
      const fresh = await import('../../src/shared/platform-errors');
      const redisModule = await import('../../src/config/redis');
      expect(redisModule.redisConfigured()).toBe(false);
      expect(() => fresh.countServerError()).not.toThrow();
      // And the refusal is still the refusal: nothing inside the counter reaches the answer.
      const fakeRes = { status: () => fakeRes, setHeader: () => fakeRes, type: () => fakeRes, send: () => fakeRes, json: () => fakeRes, req: undefined } as never;
      expect(() => errorResponse(fakeRes, 401, 'errors.invalid_credentials')).not.toThrow();
    } finally {
      process.env = saved;
      jest.resetModules();
    }
  });
});

describe('errors in the last hour', () => {
  it('sums the last 60 minutes and ignores older ones', async () => {
    const now = new Date('2026-10-12T12:30:00Z');
    countServerError(now);
    countServerError(now);
    countServerError(new Date(now.getTime() - 59 * 60_000));
    countServerError(new Date(now.getTime() - 61 * 60_000));
    await settleCounters();
    expect(await errorsLastHour(now)).toBe(3);
  });

  it('keeps each minute under its own key with an expiry', async () => {
    const now = new Date('2026-10-12T12:30:00Z');
    countServerError(now);
    await settleCounters();
    const keys = await redis.keys('platform:errors:*');
    expect(keys).toHaveLength(1);
    expect(await redis.ttl(keys[0])).toBeGreaterThan(7000);
  });

  it('counts a 5xx answer but not a 4xx or a success', async () => {
    expect(await errorsLastHour()).toBe(0);
    await request(app).get('/api/v1/no-such-route');
    await request(app).get('/health');
    await settleCounters();
    expect(await errorsLastHour()).toBe(0);

    const res = { status: () => ({ json: () => undefined }), req: undefined, setHeader: () => undefined } as never;
    errorResponse(res, 503, 'errors.service_unavailable');
    errorResponse(res, 500, 'errors.internal_server_error');
    errorResponse(res, 404, 'errors.not_found');
    await settleCounters();
    expect(await errorsLastHour()).toBe(2);
  });

  it('reads zero when Redis cannot be read', async () => {
    const original = redis.mget.bind(redis);
    (redis as unknown as { mget: unknown }).mget = () => Promise.reject(new Error('down'));
    try {
      expect(await errorsLastHour()).toBe(0);
    } finally {
      (redis as unknown as { mget: unknown }).mget = original;
    }
  });
});
