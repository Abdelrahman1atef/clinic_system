import request from 'supertest';
import app from '../../src/app';
import { bearer, createUserWithRoles } from '../setup/auth';
import { disconnectDb, prisma, resetDb } from '../setup/db';
import { clinicMonthStart } from '../setup/accounting-clock';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { processAccountingBatch } from '../../src/modules/accounting/accounting.processor';
import { bust } from '../../src/modules/entitlement/entitlement.service';

describe('v1.65 rule 49: patient credit applications', () => {
  let ctx: CycleContext;
  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  const post = (path: string, body = {}, token = ctx.accountant.token) =>
    request(app).post(`/api/v1/${path}`).set(bearer(token)).send(body);

  const closePeriod = async (start: Date) => {
    await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 100 });
    await request(app).post('/api/v1/accounting/periods/close').set(bearer(ctx.ownerToken))
      .send({ month_start: start.toISOString().slice(0, 10) }).expect(200);
  };
  const reopenPeriod = async (start: Date) => {
    await request(app).post('/api/v1/accounting/periods/reopen').set(bearer(ctx.ownerToken))
      .send({ month_start: start.toISOString().slice(0, 10), reason: 'Resume verified retained-credit recovery test' }).expect(200);
  };

  const issued = async (patientId: string) => {
    const made = await post('invoices', {
      patient_id: patientId, items: [{ description: 'Treatment', unit_price: '100.00' }],
    });
    expect(made.status).toBe(201);
    const id = made.body.data.id as string;
    expect((await post(`invoices/${id}/issue`)).status).toBe(200);
    return id;
  };

  it('applies 25 of 30 to another invoice without recording cash and prevents concurrent reuse', async () => {
    const source = await issued(ctx.patientId);
    const target = await issued(ctx.patientId);
    const unrelated = await issued(ctx.otherPatientId);
    expect((await post(`invoices/${source}/payments`, { amount: '115.00', payment_method: 'cash' })).status).toBe(201);
    expect((await post(`invoices/${source}/credit-notes`, { reason: 'Treatment returned', patient_amount: '30.00' })).status).toBe(201);
    expect((await post(`invoices/${target}/payments`, { amount: '90.00', payment_method: 'cash' })).status).toBe(201);

    const apply = (invoiceId: string, key: string) =>
      post(`invoices/${source}/settlements`, {
        source: { kind: 'existing_credit', reason: 'Apply retained patient credit to treatment invoice' }, disposition: { kind: 'apply', invoice_id: invoiceId, amount: '25.00' },
      }).set('Idempotency-Key', key);

    expect((await apply(unrelated, 'credit-apply-other')).status).toBe(404);
    const results = await Promise.all([apply(target, 'credit-apply-once'), apply(target, 'credit-apply-race')]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);

    const rows = await prisma.invoice.findMany({ where: { id: { in: [source, target] } }, include: { payments: true } });
    expect(rows.find((row) => row.id === source)?.patient_balance.toString()).toBe('-5');
    const settled = rows.find((row) => row.id === target);
    expect(settled?.patient_balance.toString()).toBe('0');
    expect(settled?.status).toBe('paid');
    expect(rows.flatMap((row) => row.payments.map((payment) => payment.kind))).toEqual(['payment', 'payment']);

    const statement = await request(app).get(`/api/v1/patients/${ctx.patientId}/statement`).set(bearer(ctx.accountant.token));
    expect(statement.status).toBe(200);
    const movements = (statement.body.data.tables as { rows: { credit_applications: { id: string; amount: string }[] }[] }[])
      .flatMap((table) => table.rows.flatMap((row) => row.credit_applications));
    expect(movements).toHaveLength(2);
    expect(movements[0]).toMatchObject({ amount: '25.00', source: { id: source }, target: { id: target } });
    expect(movements[1].id).toBe(movements[0].id);
  });

  it('rejects a target in another branch for every actor under the approved same-branch credit policy', async () => {
    const source = await issued(ctx.patientId);
    const target = await issued(ctx.patientId);
    const neighbor = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Other credit branch', code: 'CB-066' } });
    await prisma.invoice.update({ where: { id: target }, data: { branch_id: neighbor.id } });
    const clerk = await createUserWithRoles(app, ctx, ['receptionist']);
    const role = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Credit clerk', slug: 'credit_clerk' } });
    const permission = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'invoices', action: 'update' } } });
    await prisma.rolePermission.create({ data: { role_id: role.id, permission_id: permission.id, scope: 'all' } });
    await prisma.userRole.create({ data: { user_id: clerk.userId, role_id: role.id } });
    expect((await post(`invoices/${source}/payments`, { amount: '115.00', payment_method: 'cash' })).status).toBe(201);
    expect((await post(`invoices/${source}/credit-notes`, { reason: 'Treatment returned', patient_amount: '30.00' })).status).toBe(201);
    const apply = (token: string) => post(`invoices/${source}/settlements`, {
      source: { kind: 'existing_credit', reason: 'Apply retained credit to eligible treatment invoice' }, disposition: { kind: 'apply', invoice_id: target, amount: '25.00' },
    }, token).set('Idempotency-Key', 'credit-apply-branch');
    expect((await apply(clerk.token)).status).toBe(404);
    const outstanding = await request(app).get(`/api/v1/patients/${ctx.patientId}/outstanding`)
      .set(bearer(clerk.token)).query({ settlement_target: true });
    expect(outstanding.status).toBe(200);
    expect(outstanding.body.data.items).not.toContainEqual(expect.objectContaining({ id: target }));
    expect((await apply(ctx.accountant.token)).status).toBe(404);
    expect(await prisma.patientCreditApplication.count({ where: { organization_id: ctx.organizationId, source_invoice_id: source } })).toBe(0);
  });

  it('shares the credit limit with a competing refund', async () => {
    const source = await issued(ctx.patientId);
    const target = await issued(ctx.patientId);
    const receipt = await post(`invoices/${source}/payments`, { amount: '115.00', payment_method: 'cash' });
    expect(receipt.status).toBe(201);
    expect((await post(`invoices/${source}/credit-notes`, { reason: 'Treatment returned', patient_amount: '30.00' })).status).toBe(201);
    const outcomes = await Promise.all([
      post(`payments/${receipt.body.data.id}/refund`, { amount: '25.00', reason: 'Credit returned' }),
      post(`invoices/${source}/settlements`, {
        source: { kind: 'existing_credit', reason: 'Apply retained credit to eligible treatment invoice' }, disposition: { kind: 'apply', invoice_id: target, amount: '25.00' },
      }).set('Idempotency-Key', 'credit-apply-versus-refund'),
    ]);
    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual([201, 409]);
    const saved = await prisma.invoice.findUniqueOrThrow({ where: { id: source } });
    expect(saved.patient_balance.toString()).toBe('-5');
  });

  it('holds a retained-credit application in a closed period and recovers its liability transfer once', async () => {
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    const book = await prisma.accountingBook.create({ data: { organization_id: ctx.organizationId, currency: organization.currency, minor_digits: 2,
      timezone: organization.timezone, fiscal_start_month: 1, cutover_day: new Date('2026-01-01T00:00:00Z'), stock_method: 'fifo', activated_at: new Date() } });
    const mappings = [
      ['cash_drawer', 'asset', 'Credit test drawer', 'cash'], ['patient_receivable', 'asset', 'Credit test receivable', 'receivables'],
      ['insurer_receivable', 'asset', 'Credit test insurer receivable', 'receivables'], ['deferred_service', 'liability', 'Credit test deferred', 'liabilities'],
      ['tax_payable', 'liability', 'Credit test tax', 'liabilities'], ['credit_payable', 'liability', 'Credit test liability', 'liabilities'],
      ['service_revenue', 'revenue', 'Credit test revenue', 'revenue'], ['unbilled_service', 'asset', 'Credit test unbilled', 'receivables'],
    ] as const;
    for (const [source_mapping, type, name_en, statement_key] of mappings) await prisma.accountingAccount.create({ data: {
      organization_id: ctx.organizationId, book_id: book.id, source_mapping, type, name_en, name_ar: name_en,
      code: `CR_${source_mapping.toUpperCase()}`, statement_key,
    } });
    const start = await clinicMonthStart(ctx.organizationId);
    const period = await prisma.accountingPeriod.create({ data: { organization_id: ctx.organizationId, book_id: book.id, start_day: start } });
    await prisma.tenantFeatureOverride.create({ data: { organization_id: ctx.organizationId, key: 'core.accounting', enabled: true,
      reason: 'Retained credit recovery integration test', ends_at: new Date(Date.now() + 86_400_000), set_by: ctx.userId } });
    await bust(ctx.organizationId);

    const source = await issued(ctx.patientId);
    const target = await issued(ctx.patientId);
    await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 100 });
    const payment = await post(`invoices/${source}/payments`, { amount: '115.00', payment_method: 'cash' });
    expect(payment.status).toBe(201);
    await processAccountingBatch({ now: new Date(Date.now() + 90_000), batchSize: 100 });
    await closePeriod(start);
    const credit = await post(`invoices/${source}/credit-notes`, { reason: 'Retain returned service value', patient_amount: '30.00' });
    expect(credit.status).toBe(201);
    await processAccountingBatch({ now: new Date(Date.now() + 120_000), batchSize: 100 });
    const creditEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: {
      organization_id: ctx.organizationId, source_kind: 'invoice', source_id: source, event_kind: 'movement',
      payload: { path: ['movement_kind'], equals: 'credit_note' },
    } });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: creditEvent.id } })).status).toBe('review');
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, event_id: creditEvent.id } })).toBe(0);

    await reopenPeriod(start);
    await request(app).post(`/api/v1/accounting/events/${creditEvent.id}/retry`).set(bearer(ctx.ownerToken)).expect(200);
    await processAccountingBatch({ now: new Date(Date.now() + 150_000), batchSize: 100 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: creditEvent.id } })).status).toBe('posted');
    const creditJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: creditEvent.id } });
    const creditLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: creditJournal.id } });
    const creditNote = await prisma.creditNote.findUniqueOrThrow({ where: { id: credit.body.data.id } });
    const toMinor = (value: string) => {
      const [whole, fraction = ''] = value.split('.');
      return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2));
    };
    const creditTaxMinor = toMinor(creditNote.patient_tax.toString());
    const creditGrossMinor = toMinor(creditNote.patient_amount.toString());
    expect(creditGrossMinor).toBe(3000n);
    expect(creditTaxMinor).toBe(391n);
    const creditTax = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: {
      organization_id: ctx.organizationId, book_id: book.id, source_mapping: 'tax_payable',
    } } });
    const creditNoteLiability = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: {
      organization_id: ctx.organizationId, book_id: book.id, source_mapping: 'credit_payable',
    } } });
    expect(creditLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: creditTax.id, debit_minor: 391n, credit_minor: 0n }),
      expect.objectContaining({ account_id: creditNoteLiability.id, debit_minor: 0n, credit_minor: 3000n }),
    ]));
    expect(creditLines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(3000n);
    expect(creditLines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(3000n);

    await closePeriod(start);
    const applied = await post(`invoices/${source}/settlements`, {
      source: { kind: 'existing_credit', reason: 'Apply retained credit to eligible same-patient invoice' },
      disposition: { kind: 'apply', invoice_id: target, amount: '25.00' },
    }).set('Idempotency-Key', `retained-credit-closed-${crypto.randomUUID()}`);
    expect(applied.status).toBe(201);
    const event = await prisma.accountingSourceEvent.findFirstOrThrow({ where: {
      organization_id: ctx.organizationId, source_kind: 'invoice', source_id: source, event_kind: 'movement',
      payload: { path: ['movement_kind'], equals: 'credit_application' },
    } });
    expect(event.predecessor_id).toBe(creditEvent.id);
    await processAccountingBatch({ now: new Date(Date.now() + 180_000), batchSize: 100 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe('review');
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, event_id: event.id } })).toBe(0);

    await reopenPeriod(start);
    await request(app).post(`/api/v1/accounting/events/${event.id}/retry`).set(bearer(ctx.ownerToken)).expect(200);
    await processAccountingBatch({ now: new Date(Date.now() + 240_000), batchSize: 100 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe('posted');
    const journal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: event.id } });
    const lines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: journal.id } });
    const creditLiability = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: {
      organization_id: ctx.organizationId, book_id: book.id, source_mapping: 'credit_payable',
    } } });
    const patientReceivable = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: {
      organization_id: ctx.organizationId, book_id: book.id, source_mapping: 'patient_receivable',
    } } });
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: creditLiability.id, branch_id: ctx.branchId, debit_minor: 2500n, credit_minor: 0n }),
      expect.objectContaining({ account_id: patientReceivable.id, branch_id: ctx.branchId, debit_minor: 0n, credit_minor: 2500n }),
    ]));
    expect(lines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(2500n);
    expect(lines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(2500n);
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, event_id: event.id } })).toBe(1);
  }, 90_000);
});
