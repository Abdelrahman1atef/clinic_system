import request from 'supertest';
import app from '../../src/app';
import { disconnectDb } from '../setup/db';
import { matchRule } from '../../src/modules/platform-audit/platform-audit.registry';
import { msg } from '../setup/i18n';

/**
 * Audit 2026-10-19 (AUD-21): the platform audit decoded path segments with `decodeURIComponent` inside its
 * `res.on('finish')` listener — `GET /api/v1/platform/tenants/%E0%A4%A` threw `URIError` there, an uncaught exception
 * that stops the API process. The segment is now kept as written and the listener never throws.
 */
describe('platform audit with a malformed escape (audit AUD-21)', () => {
  afterAll(disconnectDb);

  it('keeps a malformed segment as written instead of throwing', () => {
    expect(matchRule('GET', '/tenants/%E0%A4%A')?.params).toEqual(expect.objectContaining({ id: '%E0%A4%A' }));
    expect(matchRule('GET', '/tenants/caf%C3%A9')?.params).toEqual(expect.objectContaining({ id: 'café' }));
  });

  it('answers 400 and keeps the process running', async () => {
    const uncaught: unknown[] = [];
    const listener = (err: unknown) => uncaught.push(err);
    process.on('uncaughtException', listener);
    try {
      const res = await request(app).get('/api/v1/platform/tenants/%E0%A4%A');
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(msg('errors.malformed_url'));
      await new Promise((resolve) => setTimeout(resolve, 100)); // the finish listener has run
      expect(uncaught).toEqual([]);
    } finally {
      process.off('uncaughtException', listener);
    }
  });

  it('answers 400, not 500, for a malformed escape on an anonymous clinic-side route, and 401 for one in the session cookie', async () => {
    expect((await request(app).post('/api/v1/webhooks/payments/%E0%A4%A').send({})).status).toBe(400);
    const refresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:5173')
      .set('X-Requested-With', 'clinic-web')
      .set('Cookie', 'clinic_rt=%E0%A4%A');
    expect(refresh.status).toBe(401);
  });
});
