import request from 'supertest';
import app from '../../src/app';
import { disconnectDb } from '../setup/db';

/** 026 (R13, FR-018): every response carries a reference — in the `X-Request-Id` header, and in error envelopes. */
describe('request reference (R13, FR-018)', () => {
  afterAll(disconnectDb);

  it('sets X-Request-Id on a successful response', async () => {
    const res = await request(app).get('/health');
    expect(res.headers['x-request-id']).toMatch(/^[0-9A-Z]{8}$/);
  });

  it('sets X-Request-Id and a matching envelope reference on a 404', async () => {
    const res = await request(app).get('/api/v1/no-such-route');
    expect(res.status).toBe(404);
    expect(res.headers['x-request-id']).toMatch(/^[0-9A-Z]{8}$/);
    expect(res.body.reference).toBe(res.headers['x-request-id']);
  });

  it('sets X-Request-Id and a matching envelope reference on a 401', async () => {
    const res = await request(app).get('/api/v1/patients');
    expect(res.status).toBe(401);
    expect(res.headers['x-request-id']).toMatch(/^[0-9A-Z]{8}$/);
    expect(res.body.reference).toBe(res.headers['x-request-id']);
  });

  it('issues a different reference on every request', async () => {
    const [a, b] = await Promise.all([request(app).get('/health'), request(app).get('/health')]);
    expect(a.headers['x-request-id']).not.toBe(b.headers['x-request-id']);
  });
});
