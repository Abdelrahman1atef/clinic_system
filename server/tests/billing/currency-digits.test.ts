import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * 045 (MVP v1.43 §12 rule 36): the clinic currency's digits are cached per organisation (one read every few minutes, not
 * one per request). A currency change — Billing settings or the organisation — takes effect in the same answer and in
 * the very next request, never after the cache expires.
 */
describe('billing: the clinic currency digits follow a currency change at once (§12 rule 36)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const service = (price: string) => {
    seq += 1;
    return request(app).post('/api/v1/services').set(bearer(ctx.ownerToken)).send({ name: `Digits ${seq}`, default_price: price });
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  it('Billing settings: SAR → KWD answers in fils at once, and the next request accepts three decimals', async () => {
    // Warms the cached digits with SAR's two.
    expect((await service('12.34')).status).toBe(201);
    expect((await service('12.345')).status).toBe(422);

    const res = await request(app).put('/api/v1/billing-settings').set(bearer(ctx.ownerToken)).send({ currency: 'KWD', default_new_consultation_fee: '7.25' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ currency: 'KWD', default_new_consultation_fee: '7.250' });

    const kwd = await service('12.345');
    expect(kwd.status).toBe(201);
    expect(kwd.body.data.default_price).toBe('12.345');
  });

  it('the organisation: KWD → SAR refuses a third decimal on the next request', async () => {
    const res = await request(app).put(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(ctx.ownerToken)).send({ currency: 'SAR' });
    expect(res.status).toBe(200);
    expect((await service('1.234')).status).toBe(422);
    expect((await service('1.23')).body.data.default_price).toBe('1.23');
  });
});
