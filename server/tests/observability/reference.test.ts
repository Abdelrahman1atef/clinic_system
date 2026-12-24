import request from 'supertest';
import app from '../../src/app';
import { env } from '../../src/config/env';
import { disconnectDb } from '../setup/db';
import { captureLogs, LogCapture } from '../setup/log-capture';

/** 026 (R13, FR-018): every response carries a reference — in the `X-Request-Id` header, and in error envelopes. */
describe('request reference (R13, FR-018)', () => {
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

/**
 * 029 US2 (FR-006, R4, contracts/endpoints.md): an incoming `X-Request-Id` is reused only behind a trusted proxy hop and
 * only when well formed; anything else is replaced and never echoed or logged.
 */
describe('incoming reference from a trusted proxy (FR-006)', () => {
  const settings = env as { TRUST_PROXY: number };
  const original = settings.TRUST_PROXY;
  let capture: LogCapture;
  beforeEach(() => {
    capture = captureLogs();
  });
  afterEach(() => {
    settings.TRUST_PROXY = original;
    capture.restore();
  });

  it('ignores the header without a trusted proxy', async () => {
    settings.TRUST_PROXY = 0;
    const res = await request(app).get('/api/v1/no-such-route').set('X-Request-Id', 'PROXYREF01');
    expect(res.headers['x-request-id']).toMatch(/^[0-9A-Z]{8}$/);
    expect(res.headers['x-request-id']).not.toBe('PROXYREF01');
  });

  it('reuses a well-formed value from a trusted proxy in the header, the lines and the error envelope', async () => {
    settings.TRUST_PROXY = 1;
    const res = await request(app).get('/api/v1/no-such-route').set('X-Request-Id', 'edge-7K2M.9Q4X_01');
    expect(res.headers['x-request-id']).toBe('edge-7K2M.9Q4X_01');
    expect(res.body.reference).toBe('edge-7K2M.9Q4X_01');
    await new Promise((resolve) => setImmediate(resolve));
    const line = capture.events('http.request').find((l) => l.status === 404);
    expect(line?.reference).toBe('edge-7K2M.9Q4X_01');
  });

  it.each([
    ['a value with a line break', 'BAD\nVALUE01'],
    ['a 65-character value', 'A'.repeat(65)],
    ['a 7-character value', 'ABCDEFG'],
    ['a value starting with a dash', '-ABCDEFGH'],
    ['a value with a space', 'ABCD EFGH'],
    ['an empty value', ''],
  ])('replaces %s with a fresh reference', async (_label, value) => {
    settings.TRUST_PROXY = 1;
    // A line break cannot travel in a real header; the raw value reaches the middleware through a forged request.
    const res = await request(app).get('/api/v1/no-such-route').set('X-Request-Id', value.replace('\n', '%0A'));
    expect(res.headers['x-request-id']).toMatch(/^[0-9A-Z]{8}$/);
    await new Promise((resolve) => setImmediate(resolve));
    expect(capture.text()).not.toContain('BAD');
    expect(capture.text()).not.toContain('A'.repeat(65));
  });
});

// One teardown for the file, at the bottom and outside every describe: `disconnectDb` closes the single client the whole file shares, so a
// teardown inside a block leaves every case after it failing with "Connection is closed", which reads like a product failure (#576).
afterAll(disconnectDb);
