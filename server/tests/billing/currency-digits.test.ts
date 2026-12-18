import crypto from 'crypto';
import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import * as organizationRepository from '../../src/modules/organization/organization.repository';
import * as organizationService from '../../src/modules/organization/organization.service';
import { runAsOrganization } from '../../src/shared/request-context';
import { clinicDigits } from '../../src/shared/currency-context';

/**
 * 045 (MVP v1.43 §12 rule 36): the clinic currency's digits are cached per organisation (one read every few minutes, not
 * one per request). A currency change — Billing settings or the organisation — takes effect in the same request (its
 * validation and its answer) and in the very next one, cached report answers included; a new organisation has its
 * digits at once; a console request reads them only once the operator is signed in.
 */
describe('billing: the clinic currency digits follow a currency change at once (§12 rule 36)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const service = (price: string) => {
    seq += 1;
    return request(app).post('/api/v1/services').set(bearer(ctx.ownerToken)).send({ name: `Digits ${seq}`, default_price: price });
  };
  const settings = (body: Record<string, unknown>) => request(app).put('/api/v1/billing-settings').set(bearer(ctx.ownerToken)).send(body);
  const outstanding = async () => (await request(app).get('/api/v1/reports/outstanding').set(bearer(ctx.ownerToken))).body.data.totals.outstanding as string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  it('Billing settings: SAR → KWD validates and answers the same request in fils, and the next request accepts three decimals', async () => {
    // Warms the cached digits (and a cached report answer) with SAR's two.
    expect((await service('12.34')).status).toBe(201);
    expect((await service('12.345')).status).toBe(422);
    expect(await outstanding()).toBe('0.00');

    const res = await settings({ currency: 'KWD', default_new_consultation_fee: '7.125' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ currency: 'KWD', default_new_consultation_fee: '7.125' });

    const kwd = await service('12.345');
    expect(kwd.status).toBe(201);
    expect(kwd.body.data.default_price).toBe('12.345');
    // The report cached under SAR is not served after the change.
    expect(await outstanding()).toBe('0.000');
  });

  it('Billing settings: KWD → SAR refuses a fee in fils in the same request (validated in the new currency)', async () => {
    const res = await settings({ currency: 'SAR', default_follow_up_fee: '1.234' });
    expect(res.status).toBe(422);
    expect((res.body.error as { field: string }[]).map((e) => e.field)).toContain('default_follow_up_fee');
    expect((await settings({})).body.data.currency).toBe('KWD');
  });

  it('the organisation: KWD → SAR refuses a third decimal on the next request', async () => {
    const res = await request(app).put(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(ctx.ownerToken)).send({ currency: 'SAR' });
    expect(res.status).toBe(200);
    expect((await service('1.234')).status).toBe(422);
    expect((await service('1.23')).body.data.default_price).toBe('1.23');
  });

  it('a new organisation has its currency digits at once (an unknown currency is never cached)', async () => {
    const created = await organizationService.createOrganization({ name: 'Fils Clinic', timezone: 'Asia/Kuwait', currency: 'KWD', country: 'KW' });
    expect(await runAsOrganization(created.id, async () => clinicDigits())).toBe(3);
  });

  it('a console request reads no clinic currency before the operator is signed in', async () => {
    const lookup = jest.spyOn(organizationRepository, 'findCurrency');
    try {
      const res = await request(app).get(`/api/v1/platform/tenants/${crypto.randomUUID()}/staff`);
      expect(res.status).toBe(401);
      expect(lookup).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
    }
  });
});
