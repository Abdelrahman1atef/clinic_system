import request from 'supertest';
import app from '../../src/app';
import { env } from '../../src/config/env';
import { disconnectDb } from '../setup/db';

/** 029 US2 (FR-003): `GET /health` carries the running image's version. */
describe('health version (FR-003)', () => {
  afterAll(disconnectDb);

  it('includes version equal to APP_VERSION', async () => {
    const res = await request(app).get('/health');
    expect(res.body.data.version).toBe(env.APP_VERSION);
  });
});
