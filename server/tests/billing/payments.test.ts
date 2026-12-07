import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { processAccountingBatch } from '../../src/modules/accounting/accounting.processor';
import { bust } from '../../src/modules/entitlement/entitlement.service';

interface Payment { id: string; payment_number: string; amount: string; payment_method: string; kind: string; invoice_id: string }
interface InvoiceBody { id: string; status: string; patient_balance: string; patient_paid: string; payments: Payment[] }

/**
 * 022 US3 (MVP v1.17 §12 rules 8, 18, 19, §21 Billing 1): taking payments — allowed statuses, the patient balance as the
 * ceiling, status after payment, numbering PAY-00001, the methods (insurance refused), audit and permissions.
 */
describe('billing: payments', () => {
  let ctx: CycleContext;
  let assistant: { token: string; userId: string };
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const invoiceOf = async (id: string) => (await request(app).get(`/api/v1/invoices/${id}`).set(bearer(ctx.accountant.token))).body.data as InvoiceBody;
  const pay = (token: string, id: string, body: Record<string, unknown>) => post(token, `invoices/${id}/payments`, body);
  const closeAccountingPeriod = async (start: Date) => {
    await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 100 });
    const configurationHeld = await prisma.accountingSourceEvent.findMany({ where: {
      organization_id: ctx.organizationId, status: 'review', last_error_code: 'accounting_needs_review',
    }, select: { id: true, source_kind: true } });
    expect(configurationHeld.every((event) => event.source_kind === 'invoice')).toBe(true);
    for (const event of configurationHeld) {
      await request(app).post(`/api/v1/accounting/events/${event.id}/retry`).set(bearer(ctx.ownerToken)).expect(200);
    }
    if (configurationHeld.length) await processAccountingBatch({ now: new Date(Date.now() + 90_000), batchSize: 100 });
    const checklist = await request(app).get('/api/v1/accounting/periods/checklist').set(bearer(ctx.ownerToken))
      .query({ month_start: start.toISOString().slice(0, 10) });
    expect(checklist.status).toBe(200);
    expect(checklist.body.data).toMatchObject({ ready: true, pending_events: 0, review_events: 0, unbalanced_journals: 0 });
    const response = await request(app).post('/api/v1/accounting/periods/close').set(bearer(ctx.ownerToken))
      .send({ month_start: start.toISOString().slice(0, 10) });
    if (response.status !== 200) throw new Error(`Accounting period close failed: ${JSON.stringify(response.body)}`);
  };
  const reopenAccountingPeriod = async (start: Date) => request(app).post('/api/v1/accounting/periods/reopen').set(bearer(ctx.ownerToken))
    .send({ month_start: start.toISOString().slice(0, 10), reason: 'Resume verified advance recovery test' }).expect(200);

  const newPatient = async (status: 'active' | 'inactive' = 'active') => {
    seq += 1;
    return prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-PAY-${seq}`, first_name: 'Pay', last_name: `Patient${seq}`, phone: `+9665000062${String(seq).padStart(2, '0')}`, status } });
  };

  /** An issued invoice for one 100.00 line; the organisation's 15 % VAT makes it 115.00. */
  const issued = async (patientId?: string, unitPrice = 100) => {
    const patient = patientId ?? (await newPatient()).id;
    const draft = await post(ctx.accountant.token, 'invoices', { patient_id: patient, items: [{ description: 'Filling', unit_price: unitPrice }] });
    expect(draft.status).toBe(201);
    const res = await post(ctx.accountant.token, `invoices/${draft.body.data.id}/issue`);
    expect(res.status).toBe(200);
    return { id: draft.body.data.id as string, patientId: patient };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
  });
  afterAll(disconnectDb);

  it('takes a part payment, then the rest; the status follows and each gets the next PAY number', async () => {
    const inv = await issued();
    const first = await pay(ctx.accountant.token, inv.id, { amount: '50.00', payment_method: 'cash' });
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ amount: '50.00', payment_method: 'cash', kind: 'payment', invoice_id: inv.id });
    expect(first.body.data.payment_number).toMatch(/^PAY-\d{5}$/);
    expect(await invoiceOf(inv.id)).toMatchObject({ status: 'partially_paid', patient_balance: '65.00', patient_paid: '50.00' });

    const second = await pay(ctx.receptionist.token, inv.id, { amount: 65, payment_method: 'card', reference_number: 'AUTH-1' });
    expect(second.status).toBe(201);
    const n = (p: string) => Number(p.slice(4));
    expect(n(second.body.data.payment_number)).toBe(n(first.body.data.payment_number) + 1);
    const paid = await invoiceOf(inv.id);
    expect(paid).toMatchObject({ status: 'paid', patient_balance: '0.00', patient_paid: '115.00' });
    expect(paid.payments).toHaveLength(2);
  });

  it('captures the invoice issue tax and payer allocation in the active accounting book', async () => {
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    await prisma.accountingBook.create({ data: {
      organization_id: ctx.organizationId,
      currency: organization.currency,
      minor_digits: 2,
      timezone: organization.timezone,
      fiscal_start_month: 1,
      cutover_day: new Date('2026-01-01T00:00:00Z'),
      stock_method: 'fifo',
      activated_at: new Date(),
    } });
    const patientId = (await newPatient()).id;
    const draft = await post(ctx.accountant.token, 'invoices', { patient_id: patientId, items: [{ description: 'Filling', unit_price: 100 }] });
    expect(draft.status).toBe(201);
    const invoiceId = draft.body.data.id as string;
    const eventResponse = await post(ctx.accountant.token, `invoices/${invoiceId}/issue`);
    expect(eventResponse.status).toBe(200);
    const event = await prisma.accountingSourceEvent.findFirstOrThrow({
      where: { organization_id: ctx.organizationId, source_kind: 'invoice', source_id: invoiceId, event_kind: 'issued' },
    });
    expect(event.payload).toMatchObject({
      patient_id: patientId,
      subtotal_minor: expect.any(String),
      patient_total_minor: expect.any(String),
      tax_minor: expect.any(String),
      allocations: [expect.objectContaining({
        patient_tax_minor: expect.any(String),
        insurer_tax_minor: expect.any(String),
      })],
    });
    const paid = await pay(ctx.accountant.token, invoiceId, { amount: '10.00', payment_method: 'cash' });
    expect(paid.status).toBe(201);
    const receiptEvent = await prisma.accountingSourceEvent.findFirstOrThrow({
      where: { organization_id: ctx.organizationId, source_kind: 'patient_payment', source_id: paid.body.data.id, event_kind: 'receipt' },
    });
    expect(receiptEvent.payload).toMatchObject({
      branch_id: ctx.branchId, invoice_id: invoiceId, patient_id: patientId, payment_method: 'cash', amount_minor: '1000',
    });
  });

  it('records an invoice-free advance as a liability source without creating an invoice payment', async () => {
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    let book = await prisma.accountingBook.findUnique({ where: { organization_id: ctx.organizationId } });
    if (!book) {
      await prisma.accountingBook.create({ data: {
        organization_id: ctx.organizationId, currency: organization.currency, minor_digits: 2,
        timezone: organization.timezone, fiscal_start_month: 1, cutover_day: new Date('2026-01-01T00:00:00Z'),
        stock_method: 'fifo', activated_at: new Date(),
      } });
      book = await prisma.accountingBook.findUniqueOrThrow({ where: { organization_id: ctx.organizationId } });
    }
    const now = new Date();
    const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    await prisma.accountingPeriod.upsert({ where: { organization_id_book_id_start_day: {
      organization_id: ctx.organizationId, book_id: book.id, start_day: periodStart,
    } }, update: {}, create: { organization_id: ctx.organizationId, book_id: book.id, start_day: periodStart } });
    for (const account of [
      { source_mapping: 'cash_drawer' as const, code: 'ADV_DRAWER', name_en: 'Advance cash drawer', name_ar: 'صندوق السلف', type: 'asset' as const, statement_key: 'cash' },
      { source_mapping: 'patient_advance' as const, code: 'ADV_LIABILITY', name_en: 'Patient advances', name_ar: 'سلف المرضى', type: 'liability' as const, statement_key: 'liabilities' },
      { source_mapping: 'patient_receivable' as const, code: 'ADV_PATIENT_AR', name_en: 'Patient receivables', name_ar: 'ذمم المرضى', type: 'asset' as const, statement_key: 'receivables' },
    ]) {
      if (!await prisma.accountingAccount.findUnique({ where: { organization_id_book_id_source_mapping: {
        organization_id: ctx.organizationId, book_id: book.id, source_mapping: account.source_mapping,
      } } })) await prisma.accountingAccount.create({ data: { ...account, organization_id: ctx.organizationId, book_id: book.id } });
    }
    const patient = await newPatient();
    const key = `advance-${crypto.randomUUID()}`;
    const receive = () => request(app).post(`/api/v1/payments/advances/${patient.id}`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', key)
      .send({ amount: '150.00', payment_method: 'cash' });
    const first = await receive();
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ patient_id: patient.id, amount: '150.00', receipt_number: expect.stringMatching(/^ADV-\d{5}$/) });
    const replay = await receive();
    expect(replay.status).toBe(201);
    expect(replay.body.data.id).toBe(first.body.data.id);
    expect(await prisma.payment.count({ where: { patient_id: patient.id } })).toBe(0);
    const event = await prisma.accountingSourceEvent.findFirstOrThrow({
      where: { organization_id: ctx.organizationId, source_kind: 'patient_advance', source_id: first.body.data.id, event_kind: 'movement', source_version: 1 },
    });
    expect(event.payload).toMatchObject({ movement_kind: 'receipt', branch_id: ctx.branchId, patient_id: patient.id, amount_minor: '15000', payment_kind: 'advance' });
    await prisma.accountingSourceEvent.updateMany({ where: {
      organization_id: ctx.organizationId, id: { not: event.id }, status: 'pending',
    }, data: { next_attempt_at: new Date(Date.now() + 3_600_000) } });
    await processAccountingBatch({ now: new Date(), batchSize: 10 });
    const posted = await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: event.id } });
    expect(posted.status).toBe('posted');
    const journal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: event.id } });
    const lines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: journal.id } });
    const drawer = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: {
      organization_id: ctx.organizationId, book_id: book.id, source_mapping: 'cash_drawer',
    } } });
    const liability = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: {
      organization_id: ctx.organizationId, book_id: book.id, source_mapping: 'patient_advance',
    } } });
    const receivable = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: {
      organization_id: ctx.organizationId, book_id: book.id, source_mapping: 'patient_receivable',
    } } });
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: drawer.id, branch_id: ctx.branchId, debit_minor: 15000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: liability.id, branch_id: ctx.branchId, debit_minor: 0n, credit_minor: 15000n }),
    ]));
    expect(lines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(15000n);
    expect(lines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(15000n);
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, event_id: event.id } })).toBe(1);
    const advanceList = await request(app).get('/api/v1/payments/advances?take=100').set(bearer(ctx.accountant.token)).expect(200);
    expect(advanceList.body.data.items.find((item: { id: string }) => item.id === first.body.data.id)).toMatchObject({ posting_status: 'posted', posting_error_code: null });
    expect(await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 10 })).toMatchObject({ posted: 0 });

    const invoice = await issued(patient.id);
    const applicationKey = `advance-apply-${crypto.randomUUID()}`;
    const apply = () => request(app).post(`/api/v1/payments/advances/${first.body.data.id}/applications`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', applicationKey)
      .send({ invoice_id: invoice.id, amount: '90.00' });
    const applied = await apply();
    expect(applied.status).toBe(201);
    expect(applied.body.data).toMatchObject({ amount: '90.00', invoice: { id: invoice.id, status: 'partially_paid', patient_balance: '25.00' } });
    expect((await apply()).body.data.id).toBe(applied.body.data.id);
    const secondInvoice = await issued(patient.id);
    const rejected = await request(app).post(`/api/v1/payments/advances/${first.body.data.id}/applications`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', `advance-apply-${crypto.randomUUID()}`)
      .send({ invoice_id: secondInvoice.id, amount: '60.01' });
    expect(rejected.status).toBe(422);
    const otherPatientInvoice = await issued((await newPatient()).id);
    const wrongPatient = await request(app).post(`/api/v1/payments/advances/${first.body.data.id}/applications`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', `advance-wrong-patient-${crypto.randomUUID()}`)
      .send({ invoice_id: otherPatientInvoice.id, amount: '1.00' });
    expect(wrongPatient.status).toBe(409);
    const applicationEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: {
      organization_id: ctx.organizationId, source_kind: 'patient_advance', source_id: first.body.data.id, event_kind: 'movement', source_version: 2,
    } });
    expect(applicationEvent.predecessor_id).toBe(event.id);
    await prisma.accountingSourceEvent.updateMany({ where: {
      organization_id: ctx.organizationId, id: { not: applicationEvent.id }, status: 'pending',
    }, data: { next_attempt_at: new Date(Date.now() + 3_600_000) } });
    await processAccountingBatch({ now: new Date(), batchSize: 10 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: applicationEvent.id } })).status).toBe('posted');
    const applicationJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: applicationEvent.id } });
    const applicationLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: applicationJournal.id } });
    expect(applicationLines).toHaveLength(2);
    expect(applicationLines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(9000n);
    expect(applicationLines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(9000n);
    expect(applicationLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: liability.id, branch_id: ctx.branchId, debit_minor: 9000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: receivable.id, branch_id: ctx.branchId, debit_minor: 0n, credit_minor: 9000n }),
    ]));
    const refundKey = `advance-refund-${crypto.randomUUID()}`;
    const refund = () => request(app).post(`/api/v1/payments/advances/${first.body.data.id}/refunds`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', refundKey)
      .send({ amount: '40.00', payment_method: 'cash', reason: 'Patient refund request' });
    const refunded = await refund();
    expect(refunded.status).toBe(201);
    expect(refunded.body.data).toMatchObject({ amount: '40.00', advance_id: first.body.data.id });
    expect((await refund()).body.data.id).toBe(refunded.body.data.id);
    const tooMuch = await request(app).post(`/api/v1/payments/advances/${first.body.data.id}/refunds`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', `advance-refund-${crypto.randomUUID()}`)
      .send({ amount: '20.01', payment_method: 'cash', reason: 'Excess refund request' });
    expect(tooMuch.status).toBe(422);
    const refundEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: {
      organization_id: ctx.organizationId, source_kind: 'patient_advance', source_id: first.body.data.id, event_kind: 'movement', source_version: 3,
    } });
    expect(refundEvent.predecessor_id).toBe(applicationEvent.id);
    await processAccountingBatch({ now: new Date(), batchSize: 10 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: refundEvent.id } })).status).toBe('posted');
    const refundJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: refundEvent.id } });
    const refundLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: refundJournal.id } });
    expect(refundLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: liability.id, branch_id: ctx.branchId, debit_minor: 4000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: drawer.id, branch_id: ctx.branchId, debit_minor: 0n, credit_minor: 4000n }),
    ]));
    expect(refundLines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(4000n);
    expect(refundLines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(4000n);
    const [applications, refunds] = await Promise.all([
      prisma.patientAdvanceApplication.aggregate({ where: { advance_id: first.body.data.id }, _sum: { amount: true } }),
      prisma.patientAdvanceRefund.aggregate({ where: { advance_id: first.body.data.id }, _sum: { amount: true } }),
    ]);
    expect(Number(first.body.data.amount) - Number(applications._sum.amount) - Number(refunds._sum.amount)).toBe(20);
    const finalRefund = await request(app).post(`/api/v1/payments/advances/${first.body.data.id}/refunds`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', `advance-final-refund-${crypto.randomUUID()}`)
      .send({ amount: '20.00', payment_method: 'cash', reason: 'Return remaining unapplied advance' });
    expect(finalRefund.status).toBe(201);
    const finalRefundEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: {
      organization_id: ctx.organizationId, source_kind: 'patient_advance', source_id: first.body.data.id, event_kind: 'movement', source_version: 4,
    } });
    await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 20 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: finalRefundEvent.id } })).status).toBe('posted');
    const finalRefundJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: finalRefundEvent.id } });
    const finalRefundLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: finalRefundJournal.id } });
    expect(finalRefundLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: liability.id, debit_minor: 2000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: drawer.id, debit_minor: 0n, credit_minor: 2000n }),
    ]));
    expect(finalRefundLines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(2000n);
    expect(finalRefundLines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(2000n);

    const concurrentAdvance = await request(app).post(`/api/v1/payments/advances/${patient.id}`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', `advance-concurrent-${crypto.randomUUID()}`)
      .send({ amount: '30.00', payment_method: 'cash' });
    expect(concurrentAdvance.status).toBe(201);
    const consume = (key: string) => request(app).post(`/api/v1/payments/advances/${concurrentAdvance.body.data.id}/applications`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', key).send({ invoice_id: secondInvoice.id, amount: '20.00' });
    const raced = await Promise.all([consume(`advance-race-${crypto.randomUUID()}`), consume(`advance-race-${crypto.randomUUID()}`)]);
    expect(raced.map((result) => result.status).sort()).toEqual([201, 422]);
    const concurrentApplications = await prisma.patientAdvanceApplication.aggregate({ where: {
      organization_id: ctx.organizationId, advance_id: concurrentAdvance.body.data.id,
    }, _sum: { amount: true } });
    expect(concurrentApplications._sum.amount?.toString()).toBe('20');
    const reverseKey = `advance-reversal-${crypto.randomUUID()}`;
    const reverse = () => request(app).post(`/api/v1/payments/advances/${concurrentAdvance.body.data.id}/reversals`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', reverseKey)
      .send({ amount: '10.00', reason: 'Correct the unused portion of a duplicate receipt' });
    const reversed = await reverse();
    expect(reversed.status).toBe(201);
    expect((await reverse()).body.data.id).toBe(reversed.body.data.id);
    const overReverse = await request(app).post(`/api/v1/payments/advances/${concurrentAdvance.body.data.id}/reversals`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', `advance-reversal-${crypto.randomUUID()}`)
      .send({ amount: '0.01', reason: 'Attempt to reverse already consumed value' });
    expect(overReverse.status).toBe(409);
    const reversalEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: {
      organization_id: ctx.organizationId, source_kind: 'patient_advance', source_id: concurrentAdvance.body.data.id,
      event_kind: 'movement', payload: { path: ['movement_kind'], equals: 'reversal' },
    } });
    await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 30 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: reversalEvent.id } })).status).toBe('posted');
    const reversalJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: reversalEvent.id } });
    const reversalLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: reversalJournal.id } });
    expect(reversalLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: liability.id, branch_id: ctx.branchId, debit_minor: 1000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: drawer.id, branch_id: ctx.branchId, debit_minor: 0n, credit_minor: 1000n }),
    ]));
    expect(reversalLines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(1000n);
    expect(reversalLines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(1000n);

    const exactAdvance = await request(app).post(`/api/v1/payments/advances/${patient.id}`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', `advance-full-${crypto.randomUUID()}`)
      .send({ amount: '23.00', payment_method: 'cash' });
    expect(exactAdvance.status).toBe(201);
    const exactInvoice = await issued(patient.id, 20);
    const fullApplication = await request(app).post(`/api/v1/payments/advances/${exactAdvance.body.data.id}/applications`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', `advance-full-apply-${crypto.randomUUID()}`)
      .send({ invoice_id: exactInvoice.id, amount: '23.00' });
    expect(fullApplication.status).toBe(201);
    expect(fullApplication.body.data.invoice).toMatchObject({ id: exactInvoice.id, status: 'paid', patient_balance: '0.00' });
    const fullEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: {
      organization_id: ctx.organizationId, source_kind: 'patient_advance', source_id: exactAdvance.body.data.id, event_kind: 'movement', source_version: 2,
    } });
    await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 20 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: fullEvent.id } })).status).toBe('posted');
    const fullJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: fullEvent.id } });
    const fullLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: fullJournal.id } });
    expect(fullLines).toHaveLength(2);
    expect(fullLines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(2300n);
    expect(fullLines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(2300n);
  });

  it('numbering starts at PAY-00001 for the organisation', async () => {
    const numbers = (await prisma.payment.findMany({ select: { payment_number: true } })).map((p) => p.payment_number).sort();
    expect(numbers[0]).toBe('PAY-00001');
  });

  it('holds an advance reversal in a published period and posts it after authorized recovery', async () => {
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    let book = await prisma.accountingBook.findUnique({ where: { organization_id: ctx.organizationId } });
    if (!book) book = await prisma.accountingBook.create({ data: {
      organization_id: ctx.organizationId, currency: organization.currency, minor_digits: 2,
      timezone: organization.timezone, fiscal_start_month: 1, cutover_day: new Date('2026-01-01T00:00:00Z'),
      stock_method: 'fifo', activated_at: new Date(),
    } });
    for (const account of [
      { source_mapping: 'cash_drawer' as const, code: 'ADV_CLOSED_DRAWER', name_en: 'Closed test cash', name_ar: 'نقد اختبار الإغلاق', type: 'asset' as const, statement_key: 'cash' },
      { source_mapping: 'patient_advance' as const, code: 'ADV_CLOSED_LIAB', name_en: 'Closed test advances', name_ar: 'سلف اختبار الإغلاق', type: 'liability' as const, statement_key: 'liabilities' },
      { source_mapping: 'patient_receivable' as const, code: 'ADV_CLOSED_AR', name_en: 'Closed test patient receivable', name_ar: 'ذمم اختبار الإغلاق', type: 'asset' as const, statement_key: 'receivables' },
      { source_mapping: 'insurer_receivable' as const, code: 'ADV_CLOSED_INSURER_AR', name_en: 'Closed test insurer receivable', name_ar: 'ذمم شركة التأمين', type: 'asset' as const, statement_key: 'receivables' },
      { source_mapping: 'deferred_service' as const, code: 'ADV_CLOSED_DEFERRED', name_en: 'Closed test deferred service', name_ar: 'خدمات مؤجلة اختبار الإغلاق', type: 'liability' as const, statement_key: 'liabilities' },
      { source_mapping: 'tax_payable' as const, code: 'ADV_CLOSED_TAX', name_en: 'Closed test tax payable', name_ar: 'ضريبة اختبار الإغلاق', type: 'liability' as const, statement_key: 'liabilities' },
      { source_mapping: 'service_revenue' as const, code: 'ADV_CLOSED_REVENUE', name_en: 'Closed test service revenue', name_ar: 'إيراد الخدمات', type: 'revenue' as const, statement_key: 'revenue' },
    ]) {
      if (!await prisma.accountingAccount.findUnique({ where: { organization_id_book_id_source_mapping: {
        organization_id: ctx.organizationId, book_id: book.id, source_mapping: account.source_mapping,
      } } })) await prisma.accountingAccount.create({ data: { ...account, organization_id: ctx.organizationId, book_id: book.id } });
    }
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    await prisma.accountingPeriod.upsert({ where: { organization_id_book_id_start_day: {
      organization_id: ctx.organizationId, book_id: book.id, start_day: start,
    } }, update: { status: 'open' }, create: { organization_id: ctx.organizationId, book_id: book.id, start_day: start, status: 'open' } });
    const patient = await newPatient();
    await prisma.accountingSourceEvent.updateMany({ where: { organization_id: ctx.organizationId, status: 'pending' }, data: { next_attempt_at: new Date() } });
    const receipt = await request(app).post(`/api/v1/payments/advances/${patient.id}`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', `advance-closed-receipt-${crypto.randomUUID()}`)
      .send({ amount: '8.00', payment_method: 'cash' });
    expect(receipt.status).toBe(201);
    await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 100 });
    const advanceEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: {
      organization_id: ctx.organizationId, source_kind: 'patient_advance', source_id: receipt.body.data.id,
      event_kind: 'movement', source_version: 1,
    } });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: advanceEvent.id } })).status).toBe('posted');

    await prisma.tenantFeatureOverride.create({ data: { organization_id: ctx.organizationId, key: 'core.accounting', enabled: true,
      reason: 'Accounting reversal recovery test', ends_at: new Date(Date.now() + 86_400_000), set_by: ctx.userId } });
    await bust(ctx.organizationId);
    await closeAccountingPeriod(start);

    const reversal = await request(app).post(`/api/v1/payments/advances/${receipt.body.data.id}/reversals`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', `advance-closed-reversal-${crypto.randomUUID()}`)
      .send({ amount: '8.00', reason: 'Correct a duplicate advance receipt' });
    expect(reversal.status).toBe(201);
    const event = await prisma.accountingSourceEvent.findFirstOrThrow({ where: {
      organization_id: ctx.organizationId, source_kind: 'patient_advance', source_id: receipt.body.data.id,
      event_kind: 'movement', source_version: 2,
    } });
    expect(event.predecessor_id).toBe(advanceEvent.id);
    await processAccountingBatch({ now: new Date(Date.now() + 120_000), batchSize: 100 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe('review');
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, event_id: event.id } })).toBe(0);

    await reopenAccountingPeriod(start);
    await request(app).post(`/api/v1/accounting/events/${event.id}/retry`).set(bearer(ctx.ownerToken)).expect(200);
    await processAccountingBatch({ now: new Date(Date.now() + 180_000), batchSize: 100 });
    const recovered = await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: event.id } });
    expect(recovered.status).toBe('posted');
    const journal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: event.id } });
    const lines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: journal.id } });
    expect(lines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(800n);
    expect(lines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(800n);
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, event_id: event.id } })).toBe(1);

    await closeAccountingPeriod(start);
    const movementAdvance = await request(app).post(`/api/v1/payments/advances/${patient.id}`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', `advance-closed-application-${crypto.randomUUID()}`)
      .send({ amount: '20.00', payment_method: 'cash' });
    expect(movementAdvance.status).toBe(201);
    await processAccountingBatch({ now: new Date(Date.now() + 240_000), batchSize: 100 });
    const movementReceipt = await prisma.accountingSourceEvent.findFirstOrThrow({ where: {
      organization_id: ctx.organizationId, source_kind: 'patient_advance', source_id: movementAdvance.body.data.id,
      event_kind: 'movement', source_version: 1,
    } });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: movementReceipt.id } })).status).toBe('review');
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, event_id: movementReceipt.id } })).toBe(0);
    await reopenAccountingPeriod(start);
    await request(app).post(`/api/v1/accounting/events/${movementReceipt.id}/retry`).set(bearer(ctx.ownerToken)).expect(200);
    await processAccountingBatch({ now: new Date(Date.now() + 255_000), batchSize: 100 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: movementReceipt.id } })).status).toBe('posted');
    const invoice = await issued(patient.id, 5);
    await processAccountingBatch({ now: new Date(Date.now() + 270_000), batchSize: 100 });
    const invoiceEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: {
      organization_id: ctx.organizationId, source_kind: 'invoice', source_id: invoice.id, event_kind: 'issued',
    } });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: invoiceEvent.id } })).status).toBe('posted');
    await closeAccountingPeriod(start);
    const application = await request(app).post(`/api/v1/payments/advances/${movementAdvance.body.data.id}/applications`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', `advance-closed-apply-${crypto.randomUUID()}`)
      .send({ invoice_id: invoice.id, amount: '5.75' });
    expect(application.status).toBe(201);
    const applicationEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: {
      organization_id: ctx.organizationId, source_kind: 'patient_advance', source_id: movementAdvance.body.data.id,
      event_kind: 'movement', source_version: 2,
    } });
    await processAccountingBatch({ now: new Date(Date.now() + 300_000), batchSize: 100 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: applicationEvent.id } })).status).toBe('review');
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, event_id: applicationEvent.id } })).toBe(0);

    await reopenAccountingPeriod(start);
    await request(app).post(`/api/v1/accounting/events/${applicationEvent.id}/retry`).set(bearer(ctx.ownerToken)).expect(200);
    await processAccountingBatch({ now: new Date(Date.now() + 360_000), batchSize: 100 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: applicationEvent.id } })).status).toBe('posted');

    await closeAccountingPeriod(start);
    const refund = await request(app).post(`/api/v1/payments/advances/${movementAdvance.body.data.id}/refunds`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', `advance-closed-refund-${crypto.randomUUID()}`)
      .send({ amount: '1.25', payment_method: 'cash', reason: 'Correct unused amount' });
    expect(refund.status).toBe(201);
    const refundEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: {
      organization_id: ctx.organizationId, source_kind: 'patient_advance', source_id: movementAdvance.body.data.id,
      event_kind: 'movement', source_version: 3,
    } });
    await processAccountingBatch({ now: new Date(Date.now() + 420_000), batchSize: 100 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: refundEvent.id } })).status).toBe('review');
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, event_id: refundEvent.id } })).toBe(0);
    await reopenAccountingPeriod(start);
    await request(app).post(`/api/v1/accounting/events/${refundEvent.id}/retry`).set(bearer(ctx.ownerToken)).expect(200);
    await processAccountingBatch({ now: new Date(Date.now() + 480_000), batchSize: 100 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: refundEvent.id } })).status).toBe('posted');
    const refundJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: refundEvent.id } });
    const refundLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: refundJournal.id } });
    expect(refundLines.reduce((sum, row) => sum + row.debit_minor, 0n)).toBe(125n);
    expect(refundLines.reduce((sum, row) => sum + row.credit_minor, 0n)).toBe(125n);
  }, 90_000);

  it('refuses more than the patient balance (422), and a refused payment changes nothing', async () => {
    const inv = await issued();
    const res = await pay(ctx.accountant.token, inv.id, { amount: '115.01', payment_method: 'cash' });
    expect(res.status).toBe(422);
    expect(res.body.message).toBe(msg('billing.payment_exceeds_balance'));
    expect(await invoiceOf(inv.id)).toMatchObject({ status: 'issued', patient_balance: '115.00' });
    expect((await pay(ctx.accountant.token, inv.id, { amount: '115.00', payment_method: 'cash' })).status).toBe(201);
  });

  it('refuses the insurance method (insurer money goes through insurer payments), a bad method, and a zero or missing amount', async () => {
    const inv = await issued();
    expect((await pay(ctx.accountant.token, inv.id, { amount: '10', payment_method: 'insurance' })).status).toBe(422);
    expect((await pay(ctx.accountant.token, inv.id, { amount: '10', payment_method: 'gold' })).status).toBe(422);
    expect((await pay(ctx.accountant.token, inv.id, { amount: '0', payment_method: 'cash' })).status).toBe(422);
    expect((await pay(ctx.accountant.token, inv.id, { payment_method: 'cash' })).status).toBe(422);
    expect((await pay(ctx.accountant.token, inv.id, { amount: '10' })).status).toBe(422);
  });

  it('takes no payment on a draft, a cancelled or a paid invoice (409)', async () => {
    const draft = await post(ctx.accountant.token, 'invoices', { patient_id: ctx.patientId, items: [{ description: 'X', unit_price: 10 }] });
    expect((await pay(ctx.accountant.token, draft.body.data.id, { amount: '1', payment_method: 'cash' })).status).toBe(409);

    const cancelled = await issued();
    await prisma.invoice.update({ where: { id: cancelled.id }, data: { status: 'cancelled', cancelled_at: new Date(), cancellation_reason: 'Mistake' } }); // an older cancelled invoice (FIN-14: issued ones are no longer cancelled)
    const res = await pay(ctx.accountant.token, cancelled.id, { amount: '1', payment_method: 'cash' });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('billing.invoice_cancelled'));

    const full = await issued();
    await pay(ctx.accountant.token, full.id, { amount: '115', payment_method: 'cash' });
    expect((await pay(ctx.accountant.token, full.id, { amount: '1', payment_method: 'cash' })).status).toBe(409);
  });

  it('takes a payment on an overdue invoice and clears it', async () => {
    const inv = await issued();
    await prisma.invoice.update({ where: { id: inv.id }, data: { status: 'overdue' } });
    expect((await pay(ctx.accountant.token, inv.id, { amount: '115', payment_method: 'bank_transfer' })).status).toBe(201);
    expect((await invoiceOf(inv.id)).status).toBe('paid');
  });

  it('an invoice that exists already takes payments although the patient is now inactive', async () => {
    const inv = await issued();
    await prisma.patient.update({ where: { id: inv.patientId }, data: { status: 'inactive' } });
    expect((await pay(ctx.accountant.token, inv.id, { amount: '20', payment_method: 'cash' })).status).toBe(201);
  });

  it('an unknown invoice is 404', async () => {
    expect((await pay(ctx.accountant.token, '6f1d2c3b-0000-4000-8000-000000000000', { amount: '1', payment_method: 'cash' })).status).toBe(404);
  });

  it('two payments at once cannot overpay (the invoice row is locked)', async () => {
    const inv = await issued();
    const results = await Promise.all([1, 2, 3].map(() => pay(ctx.accountant.token, inv.id, { amount: '100', payment_method: 'cash' })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect((await invoiceOf(inv.id)).patient_balance).toBe('15.00');
  });

  it('records the payment in the audit trail with the receiver', async () => {
    const inv = await issued();
    const res = await pay(ctx.accountant.token, inv.id, { amount: '10', payment_method: 'cash' });
    const row = await waitForAudit({ entity_type: 'payment', entity_id: res.body.data.id, action: 'create' });
    expect(row.user_id).toBe(ctx.accountant.id);
  });

  it('permissions: payments:create for owner, receptionist, accountant and doctor; not assistant', async () => {
    const inv = await issued();
    expect((await pay(ctx.doctor.token, inv.id, { amount: '1', payment_method: 'cash' })).status).toBe(201);
    expect((await pay(assistant.token, inv.id, { amount: '1', payment_method: 'cash' })).status).toBe(403);
    expect((await pay(ctx.ownerToken, inv.id, { amount: '1', payment_method: 'cash' })).status).toBe(201);
  });

  describe('GET /payments', () => {
    it('lists payments with filters and a page; doctor access is scoped and assistant is refused', async () => {
      const patient = await newPatient();
      const inv = await issued(patient.id);
      await pay(ctx.accountant.token, inv.id, { amount: '10', payment_method: 'card' });
      await pay(ctx.receptionist.token, inv.id, { amount: '5', payment_method: 'cash' });

      const all = await request(app).get(`/api/v1/payments?patient_id=${patient.id}`).set(bearer(ctx.accountant.token));
      expect(all.status).toBe(200);
      expect(all.body.data.total).toBe(2);
      expect(all.body.data.items[0]).toMatchObject({ patient_id: patient.id, invoice_id: inv.id });

      const cash = await request(app).get(`/api/v1/payments?patient_id=${patient.id}&method=cash`).set(bearer(ctx.accountant.token));
      expect(cash.body.data.items.map((p: Payment) => p.payment_method)).toEqual(['cash']);

      const mine = await request(app).get(`/api/v1/payments?patient_id=${patient.id}&received_by=${ctx.receptionist.id}`).set(bearer(ctx.accountant.token));
      expect(mine.body.data.total).toBe(1);

      const none = await request(app).get(`/api/v1/payments?patient_id=${patient.id}&from=2999-01-01`).set(bearer(ctx.accountant.token));
      expect(none.body.data.total).toBe(0);

      expect((await request(app).get('/api/v1/payments').set(bearer(ctx.doctor.token))).status).toBe(200);
      expect((await request(app).get('/api/v1/payments').set(bearer(assistant.token))).status).toBe(403);
    });
  });
});
