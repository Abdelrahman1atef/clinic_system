import request from 'supertest';
import app from '../../src/app';
import * as settingsRepository from '../../src/modules/billing-settings/billing-settings.repository';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { createAppointment, seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * F1 (audit C5-20): the currency lock (MVP v1.37 §12 rule 34) was "look for money records, then write the new currency" - two steps. A first
 * invoice issued in between left a currency change on money already written (invoices carry no currency of their own, so that relabels them).
 * The check is held open for 500 ms here, and an invoice is issued 150 ms into it: under the clinic's currency lock (shared/currency-lock.ts)
 * the issue waits for the change and is made after it, or the change is refused - it can never be made *before* a change that then goes through.
 */
describe('billing: currency change against the first invoice (C5-20)', () => {
  let ctx: CycleContext;
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { currency: 'SAR' } });
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200 } });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(disconnectDb);

  it('never lets an invoice issued during the check end up under a changed currency', async () => {
    const apt = await createAppointment(ctx);
    const draft = await request(app).post(`/api/v1/appointments/${apt.id}/invoice`).set(bearer(ctx.receptionist.token)).send({});
    expect(draft.status).toBe(201);
    const invoiceId = draft.body.data.invoice.id as string;

    const original = settingsRepository.hasMoneyRecords;
    jest.spyOn(settingsRepository, 'hasMoneyRecords').mockImplementation(async (...args) => {
      const found = await original(...args);
      await sleep(500); // the window between "no money records" and the write
      return found;
    });

    const change = request(app).put('/api/v1/billing-settings').set(bearer(ctx.ownerToken)).send({ currency: 'EGP' }).then((r) => r);
    await sleep(150);
    const issue = request(app).post(`/api/v1/invoices/${invoiceId}/issue`).set(bearer(ctx.receptionist.token)).send({}).then((r) => r);
    const [changed, issued] = await Promise.all([change, issue]);

    expect(issued.status).toBe(200);
    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { status: true, issued_at: true } });
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId }, select: { currency: true, updated_at: true } });
    expect(invoice.status).not.toBe('draft');
    if (changed.status === 200) {
      // the currency changed: the invoice was issued after it, in the new currency
      expect(organization.currency).toBe('EGP');
      expect((invoice.issued_at as Date).getTime()).toBeGreaterThanOrEqual(organization.updated_at.getTime());
    } else {
      // or the change saw the money and was refused, and the currency is as it was
      expect(changed.status).toBe(409);
      expect(organization.currency).toBe('SAR');
    }
  }, 30_000);

  it('a change that finds no money records goes through, and a later one is refused once an invoice is issued', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { currency: 'SAR' } });
    await prisma.invoice.updateMany({ where: { organization_id: ctx.organizationId }, data: { status: 'draft' } });
    const ok = await request(app).put('/api/v1/billing-settings').set(bearer(ctx.ownerToken)).send({ currency: 'USD' });
    expect(ok.status).toBe(200);
    await prisma.invoice.updateMany({ where: { organization_id: ctx.organizationId }, data: { status: 'issued', invoice_number: 'INV-RACE-1' } });
    const locked = await request(app).put('/api/v1/billing-settings').set(bearer(ctx.ownerToken)).send({ currency: 'EGP' });
    expect(locked.status).toBe(409);
  });
});
