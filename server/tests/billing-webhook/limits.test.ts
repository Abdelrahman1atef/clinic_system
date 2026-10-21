import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { env } from '../../src/config/env';
import redis from '../../src/config/redis';

/**
 * Audit 2026-10-19 (AUD-23): the provider callbacks are mounted before the /api/v1 ceiling and had no limit of their own,
 * and every refused payment callback inserted a `gateway_events` row (rule B5) — a flood of forged callbacks grew the
 * table without bound. Both routers now share a per-address limit, and refused callbacks are recorded up to a cap.
 */
const forged = () =>
  request(app)
    .post('/api/v1/webhooks/payments/sandbox')
    .set('Content-Type', 'application/json')
    .set('X-Signature', `sha256=${'0'.repeat(64)}`)
    .send(JSON.stringify({ eventId: 'evt_forged', type: 'payment.succeeded', providerPaymentId: 'pay_x' }));
const setRefusedCap = (value: number) => Object.assign(env as unknown as Record<string, number>, { RATE_LIMIT_WEBHOOK_REFUSED: value });

describe('webhook limits (audit AUD-23)', () => {
  const refusedCap = env.RATE_LIMIT_WEBHOOK_REFUSED;

  beforeAll(resetDb);
  beforeEach(async () => {
    await redis.flushdb();
    await prisma.gatewayEvent.deleteMany({});
  });
  afterEach(() => {
    setLimitOverride('webhook', undefined);
    setRefusedCap(refusedCap);
  });
  afterAll(disconnectDb);

  it('limits the callbacks one address can send, on both webhook routers', async () => {
    setLimitOverride('webhook', 3);
    expect([(await forged()).status, (await forged()).status, (await forged()).status]).toEqual([401, 401, 401]);
    const refused = await forged();
    expect(refused.status).toBe(429);
    expect(refused.headers['retry-after']).toBeDefined();
    expect((await request(app).get('/api/v1/webhooks/whatsapp')).status).toBe(429);
  });

  it('records refused payment callbacks only up to the cap, and still refuses every one', async () => {
    setRefusedCap(2);
    for (let i = 0; i < 5; i += 1) expect((await forged()).status).toBe(401);
    expect(await prisma.gatewayEvent.count({ where: { signature_valid: false } })).toBe(2);
  });
});
