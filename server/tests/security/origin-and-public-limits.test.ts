import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { disconnectDb } from '../setup/db';

/**
 * Finish plan B3 (audit C3-03, C3-04, C1-16): an address that names unknown origins, or reads the public endpoints, is counted -
 * before the CORS look-up and before the cached reads - and answered 429 past the limit.
 */
describe('per-address limits ahead of the origin look-up and on the public router', () => {
  beforeEach(async () => {
    await redis.flushdb();
  });
  afterEach(() => {
    setLimitOverride('origin-lookup', undefined);
    setLimitOverride('public-read', undefined);
  });
  afterAll(disconnectDb);

  it('C3-03: made-up origins are counted per address and refused with 429 past the limit, before any look-up', async () => {
    setLimitOverride('origin-lookup', 3);
    const answers: number[] = [];
    for (let i = 0; i < 6; i += 1) answers.push((await request(app).get('/api/v1/auth/status').set('Origin', `https://made-up-${i}.example.net`)).status);
    expect(answers.filter((s) => s === 429)).toHaveLength(3);
    expect(answers.slice(0, 3).every((s) => s !== 429)).toBe(true);
  });

  it('C3-03: the main origin and a request without an origin are not counted', async () => {
    setLimitOverride('origin-lookup', 1);
    for (let i = 0; i < 4; i += 1) {
      expect((await request(app).get('/api/v1/auth/status')).status).not.toBe(429);
      expect((await request(app).get('/api/v1/auth/status').set('Origin', 'http://localhost:5173')).status).not.toBe(429);
    }
  });

  it('C3-04 / C1-16: public reads are counted per address and refused with 429 past the limit', async () => {
    setLimitOverride('public-read', 3);
    const answers: number[] = [];
    for (let i = 0; i < 5; i += 1) answers.push((await request(app).get('/api/public/challenge')).status);
    expect(answers.filter((s) => s === 429)).toHaveLength(2);
    expect((await request(app).get('/api/public/tenant-host').query({ host: 'nobody.localhost' })).status).toBe(429);
  });
});
