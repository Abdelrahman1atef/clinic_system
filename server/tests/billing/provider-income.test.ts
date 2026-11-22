import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { parseDate } from '../../src/shared/time';
import { dayFromToday, seedCycleContext, startVisit, today, type CycleContext } from '../cycle/fixtures';
import { billedPlan } from '../reports/fixtures';

interface Income {
  provider: { id: string };
  from: string;
  to: string;
  currency: string;
  billed: string;
  collected: string;
  by_day: { date: string; billed: string; collected: string }[];
  by_service: { description: string; quantity: number; amount: string }[];
}

/**
 * 022 US10 (MVP v1.17 §12 rule 23): a provider's income — billed by the invoices' issue date, collected by the payment date
 * (refunds taken off), by day and by service. A doctor reads only their own; the accountant reads anyone's.
 */
describe('billing: provider income', () => {
  let ctx: CycleContext;
  let assistant: { token: string };
  let mine: string;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const income = (token: string, query: string) => get(token, `billing/provider-income?${query}`);

  /** A completed visit of `doctor` with one 100.00 procedure; its draft is issued by the accountant. */
  const billedVisit = async (doctor: { id: string; token: string }, patientId: string, name: string) => {
    const visit = await startVisit(app, doctor.token, { patient_id: patientId, chief_complaint: 'Pain' });
    await post(doctor.token, `encounters/${visit.id}/procedures`, { name, unit_price: '100.00' });
    const done = await post(doctor.token, `encounters/${visit.id}/complete`);
    expect(done.status).toBe(200);
    const invoiceId = done.body.data.invoice_id as string;
    expect(invoiceId).toBeTruthy();
    expect((await post(ctx.accountant.token, `invoices/${invoiceId}/issue`)).status).toBe(200);
    return invoiceId;
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
    mine = await billedVisit(ctx.doctor, ctx.patientId, 'Filling');
    await billedVisit(ctx.otherDoctor, ctx.otherPatientId, 'Crown');
  });
  afterAll(disconnectDb);

  it('bills by issue date and collects by payment date, for the chosen provider only', async () => {
    const before = await income(ctx.accountant.token, `provider_id=${ctx.doctor.id}&from=${today()}&to=${today()}`);
    expect(before.status).toBe(200);
    const b = before.body.data as Income;
    expect(b.provider.id).toBe(ctx.doctor.id);
    expect(b.billed).toBe('115.00');
    expect(b.collected).toBe('0.00');

    const paid = await post(ctx.accountant.token, `invoices/${mine}/payments`, { amount: '60.00', payment_method: 'cash' });
    expect(paid.status).toBe(201);
    const after = (await income(ctx.accountant.token, `provider_id=${ctx.doctor.id}&from=${today()}&to=${today()}`)).body.data as Income;
    expect(after.collected).toBe('60.00');

    const refund = await post(ctx.accountant.token, `payments/${paid.body.data.id}/refund`, { amount: '10.00', refund_kind: 'payment_error', reason: 'Receipt entered in error' });
    expect(refund.status).toBe(201);
    expect(((await income(ctx.accountant.token, `provider_id=${ctx.doctor.id}&from=${today()}&to=${today()}`)).body.data as Income).collected).toBe('50.00');
  });

  it('moves with the dates: billed follows the issue date, collected the payment date', async () => {
    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: mine } });
    const yesterday = dayFromToday(-1);
    await prisma.invoice.update({ where: { id: mine }, data: { issued_at: new Date(`${yesterday}T09:00:00.000Z`), invoice_date: parseDate(yesterday) } });
    const credit = await post(ctx.accountant.token, `invoices/${mine}/credit-notes`, { patient_amount: '20.00', reason: 'Price adjustment' });
    expect(credit.status).toBe(201);
    const todayOnly = (await income(ctx.accountant.token, `provider_id=${ctx.doctor.id}&from=${today()}&to=${today()}`)).body.data as Income;
    expect(todayOnly.billed).toBe('0.00');
    expect(todayOnly.collected).toBe('50.00');
    expect(todayOnly).toMatchObject({ credit_notes: '20.00', net_billed: '-20.00' });
    const wide = (await income(ctx.accountant.token, `provider_id=${ctx.doctor.id}&from=${yesterday}&to=${today()}`)).body.data as Income;
    expect(wide.billed).toBe('115.00');
    expect(wide).toMatchObject({ credit_notes: '20.00', net_billed: '95.00' });
    expect(wide.by_day.find((d) => d.date === yesterday)).toMatchObject({ billed: '115.00', collected: '0.00' });
    expect(wide.by_day.find((d) => d.date === today())).toMatchObject({ billed: '0.00', collected: '50.00' });
    await prisma.invoice.update({ where: { id: mine }, data: { issued_at: invoice.issued_at, invoice_date: invoice.invoice_date } });
  });

  it('lists the billed lines by service', async () => {
    const r = (await income(ctx.accountant.token, `provider_id=${ctx.doctor.id}&from=${today()}&to=${today()}`)).body.data as Income;
    expect(r.by_service.find((s) => s.description === 'Filling')).toMatchObject({ quantity: 1, amount: '100.00' });
    expect(r.by_service.find((s) => s.description === 'Crown')).toBeUndefined();
  });

  it('a doctor reads only their own income (403 for another provider); no provider_id means self', async () => {
    const own = await income(ctx.doctor.token, `from=${today()}&to=${today()}`);
    expect(own.status).toBe(200);
    expect(own.body.data.provider.id).toBe(ctx.doctor.id);
    expect(own.body.data.billed).toBe('115.00');
    expect((await income(ctx.doctor.token, `provider_id=${ctx.doctor.id}&from=${today()}&to=${today()}`)).status).toBe(200);
    expect((await income(ctx.doctor.token, `provider_id=${ctx.otherDoctor.id}&from=${today()}&to=${today()}`)).status).toBe(403);
  });

  it('the accountant reads any provider; the assistant and an anonymous caller are refused; a bad range is 422', async () => {
    expect((await income(ctx.accountant.token, `provider_id=${ctx.otherDoctor.id}&from=${today()}&to=${today()}`)).body.data.billed).toBe('115.00');
    expect((await income(assistant.token, `provider_id=${ctx.doctor.id}`)).status).toBe(403);
    expect((await request(app).get('/api/v1/billing/provider-income')).status).toBe(401);
    expect((await income(ctx.accountant.token, `provider_id=${ctx.doctor.id}&from=${today()}&to=${dayFromToday(-3)}`)).status).toBe(422);
    expect((await income(ctx.accountant.token, 'from=nope')).status).toBe(422);
  });

  // 025 (MVP v1.20 §15 rule 16, §12 rule 25 as amended; FR-012): plan invoices belong to the plan's provider.
  it('counts an invoice of the provider\'s treatment plan in billed, collected and by service; another provider\'s plan is not theirs', async () => {
    const before = (await income(ctx.accountant.token, `provider_id=${ctx.doctor.id}&from=${today()}&to=${today()}`)).body.data as Income;
    const serviceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Plan crown', default_price: 200 } })).id;
    const mine = await billedPlan(app, ctx, { patientId: ctx.patientId, providerId: ctx.doctor.id, serviceId, prices: [200] });
    await billedPlan(app, ctx, { patientId: ctx.otherPatientId, providerId: ctx.otherDoctor.id, serviceId, prices: [400] });
    expect((await post(ctx.accountant.token, `invoices/${mine.invoiceId}/payments`, { amount: '30.00', payment_method: 'card' })).status).toBe(201);

    const after = (await income(ctx.accountant.token, `provider_id=${ctx.doctor.id}&from=${today()}&to=${today()}`)).body.data as Income;
    expect(after.billed).toBe((Number(before.billed) + 230).toFixed(2));
    expect(after.collected).toBe((Number(before.collected) + 30).toFixed(2));
    expect(after.by_service.find((s) => s.description === 'Item 1')).toMatchObject({ quantity: 1, amount: '200.00' });
    // The other doctor's plan invoice (460.00) is theirs alone.
    const other = (await income(ctx.accountant.token, `provider_id=${ctx.otherDoctor.id}&from=${today()}&to=${today()}`)).body.data as Income;
    expect(other.billed).toBe('575.00');
    expect(other.by_service.find((s) => s.amount === '200.00')).toBeUndefined();
  });

  it('names nobody: a provider reads themselves, anyone else gets the picker list and zero figures', async () => {
    const owner = (await income(ctx.ownerToken, `from=${today()}&to=${today()}`)).body.data as Income & { providers: { id: string }[] };
    expect(owner.provider.id).toBeTruthy();
    const accountant = (await income(ctx.accountant.token, `from=${today()}&to=${today()}`)).body.data as Income & { provider: unknown; providers: { id: string }[] };
    expect(accountant.provider).toBeNull();
    expect(accountant.billed).toBe('0.00');
    expect(accountant.providers.map((p) => p.id)).toEqual(expect.arrayContaining([ctx.doctor.id, ctx.otherDoctor.id]));
    const doctor = (await income(ctx.doctor.token, `from=${today()}&to=${today()}`)).body.data as Income & { providers: unknown[] };
    expect(doctor.providers).toEqual([]);
  });

  // 052 (MVP v1.50 §12 rules 32, 39): a supplementary invoice of a visit is its doctor's, like the visit's first invoice.
  it('counts a supplementary invoice of the doctor\'s visit in their billed income, on its own issue day', async () => {
    const before = (await income(ctx.accountant.token, `provider_id=${ctx.doctor.id}&from=${today()}&to=${today()}`)).body.data as Income;
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Review' });
    expect((await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: '100.00' })).status).toBe(201);
    const sent = await post(ctx.doctor.token, `encounters/${visit.id}/bill`, { bill_as: 'coverage' });
    expect(sent.status).toBe(201);
    const first = sent.body.data.invoice.id as string;
    expect((await post(ctx.accountant.token, `invoices/${first}/issue`)).status).toBe(200);
    expect((await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Late X-ray', unit_price: '40.00' })).status).toBe(201);
    // 056: the patient has an open plan and the visit is not linked to it: the doctor classifies it before completing.
    await request(app).put(`/api/v1/encounters/${visit.id}/classification`).set(bearer(ctx.doctor.token)).send({ as: 'consultation' });
    const done = await post(ctx.doctor.token, `encounters/${visit.id}/complete`);
    const extra = done.body.data.invoice_id as string;
    expect(extra).not.toBe(first);
    expect((await post(ctx.accountant.token, `invoices/${extra}/issue`)).status).toBe(200);

    const after = (await income(ctx.accountant.token, `provider_id=${ctx.doctor.id}&from=${today()}&to=${today()}`)).body.data as Income;
    expect(after.billed).toBe((Number(before.billed) + 115 + 46).toFixed(2));
    expect(after.by_service.find((s) => s.description === 'Late X-ray')).toMatchObject({ quantity: 1, amount: '40.00' });
  });
});
