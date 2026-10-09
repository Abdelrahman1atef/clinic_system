import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedDocumentsContext, uploadAs, pdf } from '../documents/fixtures';

/**
 * 026 US2 (R11, R12, FR-010–FR-012, contracts/endpoints.md *Cross-cutting behaviour*): the front door every request
 * passes through before it reaches a route — allowed origins, security headers, body size.
 */
describe('security headers and CORS (US2)', () => {
  const ALLOWED_ORIGIN = 'http://localhost:5173'; // server/.env.test CLIENT_URL
  const OTHER_ORIGIN = 'https://evil.example.com';

  afterAll(async () => {
    await disconnectDb();
  });

  describe('CORS allowlist (FR-010)', () => {
    it('reflects the allowed origin with credentials', async () => {
      const res = await request(app).get('/health').set('Origin', ALLOWED_ORIGIN);
      expect(res.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
      expect(res.headers['access-control-allow-credentials']).toBe('true');
    });

    it('gives another origin no CORS headers', async () => {
      const res = await request(app).get('/health').set('Origin', OTHER_ORIGIN);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
      expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    });

    it('a preflight for the allowed origin is accepted', async () => {
      const res = await request(app)
        .options('/api/v1/patients')
        .set('Origin', ALLOWED_ORIGIN)
        .set('Access-Control-Request-Method', 'GET');
      expect(res.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    });
  });

  describe('security headers (FR-011)', () => {
    beforeAll(async () => {
      // Isolate from whatever another suite left behind in the shared test database — `seedDocumentsContext`
      // (via `seedOrgBranchAdmin`) always creates the same admin@test.clinic address.
      await resetDb();
    });

    const expectBaselineHeaders = (headers: Record<string, string | string[] | undefined>) => {
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['referrer-policy']).toBe('no-referrer');
      expect(headers['cross-origin-resource-policy']).toBe('same-origin');
      expect(headers['permissions-policy']).toBe('camera=(), microphone=(self), geolocation=()');
      expect(headers['content-security-policy']).toBeTruthy();
      expect(headers['x-powered-by']).toBeUndefined();
    };

    it('are present on a JSON success response', async () => {
      const res = await request(app).get('/health');
      expectBaselineHeaders(res.headers);
      expect(res.headers['content-security-policy']).toMatch(/default-src 'none'/);
    });

    it('are present on a JSON error response', async () => {
      const res = await request(app).get('/api/v1/this-route-does-not-exist');
      expect(res.status).toBe(404);
      expectBaselineHeaders(res.headers);
    });

    it('are present on a file (download) response, which keeps its own sandboxed CSP', async () => {
      const ctx = await seedDocumentsContext(app);
      const uploaded = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'headers.pdf' });
      const res = await request(app)
        .get(`/api/v1/documents/${uploaded.body.data.id}/download`)
        .set('Authorization', `Bearer ${ctx.doctorToken}`);
      expect(res.status).toBe(200);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(res.headers['cross-origin-resource-policy']).toBe('same-origin');
      expect(res.headers['permissions-policy']).toBe('camera=(), microphone=(self), geolocation=()');
      // fileResponse (utils/response.ts) replaces the global CSP with a sandboxed one for downloads (R11).
      expect(res.headers['content-security-policy']).toBe('sandbox');
    });

    it('does not send Strict-Transport-Security outside production (APP_ENV=development under test)', async () => {
      const res = await request(app).get('/health');
      expect(res.headers['strict-transport-security']).toBeUndefined();
    });
  });

  describe('body size limit (FR-012)', () => {
    it('refuses a JSON body over MAX_JSON_BODY with 413 errors.payload_too_large', async () => {
      const res = await request(app)
        .post('/api/v1/auth/login')
        .set('Content-Type', 'application/json')
        .send({ email: 'a@b.com', password: 'x', padding: 'a'.repeat(1_500_000) });
      expect(res.status).toBe(413);
      expect(res.body.status).toBe('error');
      expect(res.body.message).toBeTruthy();
      expect(res.body.reference).toBeTruthy();
    });
  });
});
