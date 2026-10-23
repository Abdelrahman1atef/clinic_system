import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { createAppointment, seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * Owner 2026-10-23 (MVP v1.37 §12 rule 34): the clinic chooses its currency — any ISO 4217 code — in Billing settings. It is
 * locked once the clinic has an issued invoice or a payment, because invoices, receipts and reports carry no currency of
 * their own and a later change would relabel them. `PUT /organizations/:id` follows the same rule.
 */
describe('billing: the clinic currency (§12 rule 34)', () => {
  let ctx: CycleContext;

  const get = (token: string) => request(app).get('/api/v1/billing-settings').set(bearer(token));
  const put = (token: string, body: Record<string, unknown>) => request(app).put('/api/v1/billing-settings').set(bearer(token)).send(body);
  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { currency: 'SAR' } });
    // A new consultation of 200, so a check-in invoice has something to bill.
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200 } });
  });
  afterAll(disconnectDb);

  it('is chosen from every ISO 4217 code (any case) and audited; an unknown code is refused', async () => {
    const before = await get(ctx.ownerToken);
    expect(before.body.data).toMatchObject({ currency: 'SAR', currency_locked: false });

    const res = await put(ctx.ownerToken, { currency: 'egp' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ currency: 'EGP', currency_locked: false });
    const entry = await waitForAudit({ entity_type: 'billing_settings', entity_id: ctx.organizationId, action: 'update' });
    expect(entry.changes).toMatchObject({ currency: { before: 'SAR', after: 'EGP' } });

    expect((await put(ctx.ownerToken, { currency: 'USD' })).body.data.currency).toBe('USD');
    const refused = await put(ctx.ownerToken, { currency: 'ABC' });
    expect(refused.status).toBe(422);
    expect((refused.body.error as { field: string }[])[0].field).toBe('currency');
  });

  it('a draft invoice does not lock it; an issued invoice does — billing settings and the organisation update refuse (409)', async () => {
    await put(ctx.ownerToken, { currency: 'SAR' });
    const apt = await createAppointment(ctx);
    const draft = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
    expect(draft.status).toBe(201);
    expect((await get(ctx.ownerToken)).body.data.currency_locked).toBe(false);

    expect((await post(ctx.receptionist.token, `invoices/${draft.body.data.invoice.id}/issue`)).status).toBe(200);
    expect((await get(ctx.ownerToken)).body.data.currency_locked).toBe(true);

    const refused = await put(ctx.ownerToken, { currency: 'EGP' });
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe(msg('billing_settings.currency_locked'));
    expect((await put(ctx.ownerToken, { currency: 'sar', vat_rate: '15' })).status).toBe(200); // the same currency is not a change

    const viaOrganization = await request(app).put(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(ctx.ownerToken)).send({ currency: 'EGP' });
    expect(viaOrganization.status).toBe(409);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).currency).toBe('SAR');
  });
});
