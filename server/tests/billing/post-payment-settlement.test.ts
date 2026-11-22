import request from 'supertest';
import app from '../../src/app';
import * as einvoiceHooks from '../../src/shared/einvoice-hooks';
import * as audit from '../../src/modules/audit/audit.service';
import { conflict } from '../../src/shared/errors';
import { bearer } from '../setup/auth';
import { disconnectDb, prisma, resetDb } from '../setup/db';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';

describe('v1.65 rule 49: post-payment discounts', () => {
  let ctx: CycleContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { max_discount_pct: 20 } });
  });
  afterAll(disconnectDb);
  afterEach(() => jest.restoreAllMocks());

  const post = (path: string, body = {}, token = ctx.accountant.token) =>
    request(app).post(`/api/v1/${path}`).set(bearer(token)).send(body);

  const paidInvoice = async () => {
    const made = await post('invoices', {
      patient_id: ctx.patientId, items: [{ description: 'Consultation', unit_price: '100.00' }],
    });
    expect(made.status).toBe(201);
    const id = made.body.data.id as string;
    expect((await post(`invoices/${id}/issue`)).status).toBe(200);
    const cash = await post(`invoices/${id}/payments`, { amount: '65.00', payment_method: 'cash' });
    const card = await post(`invoices/${id}/payments`, { amount: '50.00', payment_method: 'card' });
    expect([cash.status, card.status]).toEqual([201, 201]);
    return { id, cashId: cash.body.data.id as string, cardId: card.body.data.id as string };
  };

  type Disposition = { kind: 'retain' } | { kind: 'refund'; allocations: { payment_id: string; amount: string }[] };
  const discount = (amount: string, disposition: Disposition = { kind: 'retain' }) => ({
    source: { kind: 'post_payment_discount', amount, reason: 'Approved price adjustment' }, disposition,
  });

  const settle = (id: string, key: string, body: Record<string, unknown>, token = ctx.accountant.token) =>
    post(`invoices/${id}/settlements`, body, token).set('Idempotency-Key', key);

  it('creates one credit note and refunds the original receipts by method, including on retry', async () => {
    const invoice = await paidInvoice();
    const events = jest.spyOn(audit, 'record');
    const body = discount('20.00', {
      kind: 'refund',
      allocations: [{ payment_id: invoice.cashId, amount: '5.00' }, { payment_id: invoice.cardId, amount: '15.00' }],
    });
    const a = await settle(invoice.id, 'discount-refund-01', body);
    expect(a.status).toBe(201);
    const b = await settle(invoice.id, 'discount-refund-01', body);
    expect(b.body.data).toEqual(a.body.data);
    expect(events.mock.calls.filter(([event]) => event.description === 'invoice.settlement' && event.entity_id === invoice.id)).toHaveLength(1);
    expect((await settle(invoice.id, 'discount-refund-01', discount('10.00'))).status).toBe(409);

    const saved = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id }, include: { payments: true, credit_notes: true },
    });
    expect(saved.patient_balance.toString()).toBe('0');
    expect(saved.credit_notes.map((note) => note.patient_amount.toString())).toEqual(['20']);
    expect(saved.payments.filter((payment) => payment.kind === 'refund')).toEqual(expect.arrayContaining([
      expect.objectContaining({ refund_of_payment_id: invoice.cashId, payment_method: 'cash' }),
      expect.objectContaining({ refund_of_payment_id: invoice.cardId, payment_method: 'card' }),
    ]));
    expect(saved.payments.filter((payment) => payment.kind === 'refund')).toHaveLength(2);
  });

  it('does not apply a series of discounts over the cap until a second user approves', async () => {
    const invoice = await paidInvoice();
    expect((await settle(invoice.id, 'discount-split-01', discount('15.00'))).status).toBe(201);
    const pending = await settle(invoice.id, 'discount-split-02', discount('10.00'));
    expect(pending.status).toBe(201);
    const id = pending.body.data.discount_request.id as string;
    expect(await prisma.creditNote.count({ where: { invoice_id: invoice.id } })).toBe(1);
    expect((await post(`invoice-discount-requests/${id}/approve`)).status).toBe(403);
    expect((await post(`invoice-discount-requests/${id}/approve`, {}, ctx.ownerToken)).status).toBe(200);
    expect(await prisma.creditNote.count({ where: { invoice_id: invoice.id } })).toBe(2);
  });

  it('takes a percentage of the share before tax, credits its tax too, and caps on that share (rule 49 (b))', async () => {
    const byPercent = await paidInvoice();
    const percent = await settle(byPercent.id, 'discount-percent-01', {
      source: { kind: 'post_payment_discount', percentage: '10', reason: 'Approved price adjustment' }, disposition: { kind: 'retain' },
    });
    expect(percent.status).toBe(201);
    const note = await prisma.creditNote.findFirstOrThrow({ where: { invoice_id: byPercent.id } });
    expect([note.patient_amount.toString(), note.patient_tax.toString()]).toEqual(['11.5', '1.5']);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: byPercent.id } })).patient_balance.toString()).toBe('-11.5');

    // 23.00 with its tax is 20.00 of the share: exactly the 20 % ceiling, so it is issued without a second user.
    const atCap = await paidInvoice();
    const issued = await settle(atCap.id, 'discount-at-cap-01', discount('23.00'));
    expect(issued.status).toBe(201);
    expect(issued.body.data.discount_request).toBeUndefined();
    expect(await prisma.creditNote.count({ where: { invoice_id: atCap.id } })).toBe(1);
    const over = await settle(atCap.id, 'discount-at-cap-02', discount('1.15'));
    expect(over.body.data.discount_request).toMatchObject({ status: 'requested' });
  });

  it('checks a queued request before it waits, counts invoice-level notes, and keeps the decision with another user', async () => {
    const invoice = await paidInvoice();
    // An invoice-level credit note is a prior discount toward the ceiling.
    expect((await post(`invoices/${invoice.id}/credit-notes`, { reason: 'Price correction', patient_amount: '11.50' })).status).toBe(201);
    // 13.80 adds to the 11.50 already credited: 25.30 of credit, less than the 30.00 asked back.
    const overRefund = await settle(invoice.id, 'discount-check-01', discount('13.80', {
      kind: 'refund', allocations: [{ payment_id: invoice.cashId, amount: '30.00' }],
    }));
    expect(overRefund.status).toBe(409);
    expect(await prisma.invoiceDiscountRequest.count({ where: { invoice_id: invoice.id } })).toBe(0);

    const queued = await settle(invoice.id, 'discount-check-02', discount('13.80', {
      kind: 'refund', allocations: [{ payment_id: invoice.cashId, amount: '13.80' }],
    }), ctx.ownerToken);
    expect(queued.status).toBe(201);
    const id = queued.body.data.discount_request.id as string;
    expect((await post(`invoice-discount-requests/${id}/decline`, { reason: 'Not mine to decide' }, ctx.ownerToken)).status).toBe(403);
    expect((await prisma.invoiceDiscountRequest.findUniqueOrThrow({ where: { id } })).status).toBe('requested');

    const kept = await post(`invoices/${invoice.id}/settlements`, {
      source: { kind: 'existing_credit' }, disposition: { kind: 'retain' },
    }).set('Idempotency-Key', 'discount-check-03');
    expect(kept.status).toBe(422);
  });

  it('keeps the insurer share unchanged when refunding a discount on the patient share', async () => {
    const insurer = await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Settlement Insurer' } });
    const coverage = await request(app).put(`/api/v1/patients/${ctx.otherPatientId}/coverage`).set(bearer(ctx.ownerToken))
      .send({ file_type: 'insurance', insurance_company_id: insurer.id, card_expiry: '2099-01-01', copay_pct: 20,
        national_id: '1000000098', national_id_type: 'national_id' });
    expect(coverage.status).toBe(200);
    const draft = await post('invoices', {
      patient_id: ctx.otherPatientId, items: [{ description: 'Treatment', unit_price: '100.00' }],
    });
    expect(draft.status).toBe(201);
    const id = draft.body.data.id as string;
    expect((await post(`invoices/${id}/issue`)).status).toBe(200);
    const receipt = await post(`invoices/${id}/payments`, { amount: '23.00', payment_method: 'card' });
    expect(receipt.status).toBe(201);
    const res = await settle(id, 'discount-insured-01', discount('4.00', {
      kind: 'refund', allocations: [{ payment_id: receipt.body.data.id, amount: '4.00' }],
    }));
    expect(res.status).toBe(201);
    const row = await prisma.invoice.findUniqueOrThrow({ where: { id } });
    expect(row.patient_balance.toString()).toBe('0');
    expect(row.patient_paid.toString()).toBe('19');
    expect(row.insurer_balance.toString()).toBe('92');
    expect(row.credit_insurer.toString()).toBe('0');
  });

  it('rolls back the note and refund if the local e-invoice cannot be issued', async () => {
    const invoice = await paidInvoice();
    jest.spyOn(einvoiceHooks, 'runOnIssued').mockRejectedValueOnce(conflict('billing.credit_not_allowed'));
    const body = discount('10.00', {
      kind: 'refund', allocations: [{ payment_id: invoice.cashId, amount: '10.00' }],
    });
    expect((await settle(invoice.id, 'discount-rollback-01', body)).status).toBe(409);
    expect(await prisma.creditNote.count({ where: { invoice_id: invoice.id } })).toBe(0);
    expect(await prisma.payment.count({ where: { invoice_id: invoice.id, kind: 'refund' } })).toBe(0);
    expect((await settle(invoice.id, 'discount-rollback-01', body)).status).toBe(201);
  });
});
