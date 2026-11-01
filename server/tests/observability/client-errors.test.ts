import request from 'supertest';
import Transport from 'winston-transport';
import app from '../../src/app';
import { logger } from '../../src/config/logger';
import { resetDb, disconnectDb, prisma } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import * as errorTracking from '../../src/shared/error-tracking';
import redis from '../../src/config/redis';
import { flushExceptSessions } from '../setup/redis';

/** Captures every line the real logger writes, in memory (same helper as `observability/redaction.test.ts`). */
class CaptureTransport extends Transport {
  lines: Record<string, unknown>[] = [];
  log(info: Record<string, unknown>, callback: () => void) {
    this.lines.push(info);
    callback();
  }
}

/**
 * 026 (D7, FR-020, contracts/endpoints.md *Client error reports*): the client's own crash reports — JWT required,
 * 20 per minute per user, never audited (it changes no data), logged redacted and forwarded to error tracking when
 * one is configured.
 */
describe('POST /client-errors (D7, FR-020)', () => {
  let ctx: SeededContext;
  let token: string;
  let capture: CaptureTransport;
  const originalLevel = logger.level;
  const originalSilent = logger.silent;

  const payload = {
    message: 'Cannot read properties of undefined',
    stack: 'TypeError: boom\n  at Component (App.tsx:12)',
    route: '/patients/123',
    reference: '7F3KQ92M',
    user_agent: 'Mozilla/5.0 (test)',
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });

  beforeEach(() => {
    capture = new CaptureTransport();
    logger.silent = false;
    logger.level = 'error';
    logger.add(capture);
  });

  afterEach(() => {
    logger.remove(capture);
    logger.silent = originalSilent;
    logger.level = originalLevel;
    setLimitOverride('client-errors', undefined);
    jest.restoreAllMocks();
  });

  afterAll(disconnectDb);

  it('accepts a report and answers 204 with no body', async () => {
    const res = await request(app).post('/api/v1/client-errors').set(bearer(token)).send(payload);
    expect(res.status).toBe(204);
    expect(res.body).toEqual({});
  });

  it('requires a JWT', async () => {
    const res = await request(app).post('/api/v1/client-errors').send(payload);
    expect(res.status).toBe(401);
  });

  it('422s when message or route is missing', async () => {
    const res = await request(app).post('/api/v1/client-errors').set(bearer(token)).send({ route: '/x' });
    expect(res.status).toBe(422);
    expect((res.body.error as { field: string }[]).map((e) => e.field)).toContain('message');
  });

  it('422s when a field is over its length limit', async () => {
    const res = await request(app)
      .post('/api/v1/client-errors')
      .set(bearer(token))
      .send({ message: 'x'.repeat(501), route: '/y'.repeat(150) });
    expect(res.status).toBe(422);
  });

  it('logs the report at error level, redacted, with the caller’s organisation and user ids', async () => {
    await request(app).post('/api/v1/client-errors').set(bearer(token)).send(payload);
    const line = capture.lines.find((l) => l.message === 'Client error reported');
    expect(line).toBeDefined();
    expect(line!.user_id).toBe(ctx.userId);
    expect(line!.organization_id).toBe(ctx.organizationId);
    expect(line!.route).toBe('/patients/123');
    expect(line!.client_reference).toBe('7F3KQ92M');
    expect(line!.client_message).toBe(payload.message);
  });

  it('writes no audit entry — a crash report changes no data', async () => {
    const before = await prisma.auditLog.count();
    await request(app).post('/api/v1/client-errors').set(bearer(token)).send(payload);
    const after = await prisma.auditLog.count();
    expect(after).toBe(before);
  });

  it('forwards the report to error tracking when one is configured', async () => {
    const spy = jest.spyOn(errorTracking, 'reportError').mockResolvedValue(undefined);
    await request(app).post('/api/v1/client-errors').set(bearer(token)).send(payload);
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ message: payload.message }),
      expect.objectContaining({ reference: '7F3KQ92M', route: '/patients/123' })
    );
  });

  it('refuses once the per-minute-per-user limit is exceeded (429)', async () => {
    await flushExceptSessions(); // earlier tests in this file already counted a few hits against the same user
    setLimitOverride('client-errors', 3);
    for (let i = 0; i < 3; i++) {
      const res = await request(app).post('/api/v1/client-errors').set(bearer(token)).send(payload);
      expect(res.status).toBe(204);
    }
    const refused = await request(app).post('/api/v1/client-errors').set(bearer(token)).send(payload);
    expect(refused.status).toBe(429);
    expect(refused.headers['retry-after']).toBeDefined();
    expect(refused.body.error.retry_after_seconds).toBeGreaterThan(0);
  });
});
