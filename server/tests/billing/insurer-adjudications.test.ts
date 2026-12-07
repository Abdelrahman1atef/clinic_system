import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles, provisionRoles, setUpBilling, type SeededContext } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { processAccountingBatch } from '../../src/modules/accounting/accounting.processor';
import { bust } from '../../src/modules/entitlement/entitlement.service';

describe('billing: insurer denial adjudication', () => {
  let ctx: CycleContext;
  let assistant: { token: string; userId: string };
  let companyId: string;
  let bookId: string;
  let seq = 0;
  const post = (token: string, url: string, body: Record<string, unknown>, key?: string) => {
    const req = request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
    return key ? req.set('Idempotency-Key', key) : req;
  };

  const makeInvoice = async () => {
    seq += 1;
    const patient = await prisma.patient.create({ data: {
      branch_id: ctx.branchId, patient_number: `P-ADJ-${seq}`, first_name: 'Adj', last_name: `Patient${seq}`,
      national_id: `21003${String(seq).padStart(5, '0')}`, national_id_type: 'iqama', phone: `+9665000261${String(seq).padStart(2, '0')}`,
    } });
    const coverage = await request(app).put(`/api/v1/patients/${patient.id}/coverage`).set(bearer(ctx.ownerToken))
      .send({ file_type: 'insurance', insurance_company_id: companyId, card_expiry: '2099-01-01', copay_pct: 20 });
    expect(coverage.status).toBe(200);
    const draft = await request(app).post('/api/v1/invoices').set(bearer(ctx.accountant.token))
      .send({ patient_id: patient.id, items: [{ description: 'Adjudicated service', unit_price: 100 }] });
    expect(draft.status).toBe(201);
    const issued = await request(app).post(`/api/v1/invoices/${draft.body.data.id}/issue`).set(bearer(ctx.accountant.token)).send({});
    expect(issued.status).toBe(200);
    return draft.body.data.id as string;
  };

  const adjudicate = (token: string, invoiceId: string, decision: string, amount: string, key: string, invoiceItemId?: string, resolves?: string) =>
    post(token, `insurer-payments/adjudications/${invoiceId}`, {
      decision, amount, payer_reason: 'Service exceeds the contracted unit limit', contract_reference: 'Schedule A, section 4.2',
      ...(invoiceItemId ? { invoice_item_id: invoiceItemId } : {}),
      ...(resolves ? { resolves_adjudication_id: resolves } : {}),
    }, key);

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    await prisma.tenantFeatureOverride.create({ data: { organization_id: ctx.organizationId, key: 'core.accounting', enabled: true,
      reason: 'Accounting event recovery integration test', ends_at: new Date(Date.now() + 86_400_000), set_by: ctx.userId } });
    await bust(ctx.organizationId);
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
    companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Adjudication Insurer' } })).id;
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    const book = await prisma.accountingBook.create({ data: {
      organization_id: ctx.organizationId, currency: organization.currency, minor_digits: 2, timezone: organization.timezone,
      fiscal_start_month: 1, cutover_day: new Date('2026-01-01T00:00:00Z'), stock_method: 'fifo', activated_at: new Date(),
    } });
    bookId = book.id;
    const mappings = [
      ['patient_receivable', 'asset', 'Adjudication patient receivable', 'receivables'],
      ['cash_drawer', 'asset', 'Adjudication cash drawer', 'cash'],
      ['insurer_receivable', 'asset', 'Adjudication insurer receivable', 'receivables'],
      ['deferred_service', 'liability', 'Adjudication deferred service', 'liabilities'],
      ['credit_payable', 'liability', 'Adjudication patient credit', 'liabilities'],
      ['tax_payable', 'liability', 'Adjudication tax', 'liabilities'],
      ['service_revenue', 'revenue', 'Adjudication service revenue', 'revenue'],
      ['operating_expense', 'expense', 'Adjudication credit loss', 'expenses'],
    ] as const;
    for (const [source_mapping, type, name_en, statement_key] of mappings) {
      await prisma.accountingAccount.create({ data: {
        organization_id: ctx.organizationId, book_id: book.id, source_mapping, type, name_en, name_ar: name_en,
        code: `ADJ_${source_mapping.toUpperCase()}`, statement_key,
      } });
    }
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    await prisma.accountingPeriod.create({ data: { organization_id: ctx.organizationId, book_id: book.id, start_day: start } });
  });
  afterAll(disconnectDb);

  it('records appeal without reducing insurer receivable, then transfers allowed patient responsibility and posts balanced adjustments', async () => {
    const appealInvoice = await makeInvoice();
    const appealKey = `adj-${crypto.randomUUID()}`;
    const appeal = await adjudicate(ctx.accountant.token, appealInvoice, 'await_appeal', '12.00', appealKey);
    expect(appeal.status).toBe(201);
    const appealAgain = await adjudicate(ctx.accountant.token, appealInvoice, 'await_appeal', '12.00', appealKey);
    expect(appealAgain.status).toBe(201);
    const appealData = await prisma.insurerAdjudication.findUniqueOrThrow({ where: { id: appeal.body.data.id } });
    expect(appealData.decision).toBe('await_appeal');
    expect(appealData.amount.toString()).toBe('12');
    expect(appealData.payer_reason).toBe('Service exceeds the contracted unit limit');
    expect(appealData.contract_reference).toBe('Schedule A, section 4.2');
    const appealed = await prisma.invoice.findUniqueOrThrow({ where: { id: appealInvoice } });
    expect(appealed.insurer_balance.toString()).toBe('92');

    const upholdKey = `adj-upheld-${crypto.randomUUID()}`;
    const uphold = await adjudicate(ctx.accountant.token, appealInvoice, 'appeal_upheld', '5.00', upholdKey, undefined, appealData.id);
    expect(uphold.status).toBe(201);
    expect(uphold.body.data.resolves_adjudication_id).toBe(appealData.id);
    expect((await adjudicate(ctx.accountant.token, appealInvoice, 'appeal_upheld', '5.00', upholdKey, undefined, appealData.id)).body.data.id).toBe(uphold.body.data.id);
    const current = new Date();
    const periodStart = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), 1));
    await prisma.accountingPeriod.updateMany({ where: { organization_id: ctx.organizationId, book_id: bookId, start_day: periodStart }, data: { status: 'published' } });
    const denialResolution = await adjudicate(ctx.accountant.token, appealInvoice, 'transfer_to_patient', '7.00', `adj-appeal-loss-${crypto.randomUUID()}`, undefined, appealData.id);
    expect(denialResolution.status).toBe(201);
    expect(denialResolution.body.data.resolves_adjudication_id).toBe(appealData.id);
    const appealResolutions = await prisma.insurerAdjudication.findMany({ where: { resolves_adjudication_id: appealData.id } });
    expect(appealResolutions.map((row) => row.amount.toString()).sort()).toEqual(['5', '7']);
    const resolvedInvoice = await prisma.invoice.findUniqueOrThrow({ where: { id: appealInvoice } });
    expect(resolvedInvoice.insurer_balance.toString()).toBe('85');
    const appealEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { source_kind: 'insurer_adjudication', source_id: denialResolution.body.data.id } });
    await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: appealEvent.id } })).status).toBe('review');
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, event_id: appealEvent.id } })).toBe(0);
    await prisma.accountingPeriod.updateMany({ where: { organization_id: ctx.organizationId, book_id: bookId, start_day: periodStart }, data: { status: 'open' } });
    await request(app).post(`/api/v1/accounting/events/${appealEvent.id}/retry`).set(bearer(ctx.ownerToken)).expect(200);
    await processAccountingBatch({ now: new Date(Date.now() + 120_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: appealEvent.id } })).status).toBe('posted');
    const appealJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: appealEvent.id } });
    const appealLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: appealJournal.id } });
    expect(appealLines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(700n);
    expect(appealLines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(700n);
    const payerReview = await request(app).get('/api/v1/insurer-payments/adjudications').set(bearer(ctx.accountant.token)).expect(200);
    expect(payerReview.body.data.items.find((item: { id: string }) => item.id === appealData.id).resolutions).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: denialResolution.body.data.id, posting_status: 'posted', posting_error_code: null }),
    ]));
    expect(await prisma.accountingSourceEvent.count({ where: { source_kind: 'insurer_adjudication', source_id: appealData.id } })).toBe(0);

    const invoiceId = await makeInvoice();
    const transferKey = `adj-transfer-${crypto.randomUUID()}`;
    const transfer = await adjudicate(ctx.accountant.token, invoiceId, 'transfer_to_patient', '20.00', transferKey);
    expect(transfer.status).toBe(201);
    const replay = await adjudicate(ctx.accountant.token, invoiceId, 'transfer_to_patient', '20.00', transferKey);
    expect(replay.body.data.id).toBe(transfer.body.data.id);
    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    expect(invoice.patient_balance.toString()).toBe('43');
    expect(invoice.insurer_balance.toString()).toBe('72');
    const event = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { source_kind: 'insurer_adjudication', source_id: transfer.body.data.id } });
    await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe('posted');
    const journal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: event.id } });
    const lines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: journal.id } });
    const patientAr = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: { organization_id: ctx.organizationId, book_id: bookId, source_mapping: 'patient_receivable' } } });
    const insurerAr = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: { organization_id: ctx.organizationId, book_id: bookId, source_mapping: 'insurer_receivable' } } });
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: patientAr.id, branch_id: ctx.branchId, debit_minor: 2000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: insurerAr.id, branch_id: ctx.branchId, debit_minor: 0n, credit_minor: 2000n }),
    ]));
    expect(lines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(2000n);
    expect(lines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(2000n);
    expect(await processAccountingBatch({ now: new Date(Date.now() + 120_000), batchSize: 50 })).toMatchObject({ posted: 0 });
  });

  it('recognizes a fully denied insurer amount as credit loss without erasing original invoice or revenue', async () => {
    const invoiceId = await makeInvoice();
    const result = await adjudicate(ctx.accountant.token, invoiceId, 'credit_loss', '92.00', `adj-loss-${crypto.randomUUID()}`);
    expect(result.status).toBe(201);
    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    expect(invoice.insurer_balance.toString()).toBe('0');
    expect(invoice.insurer_total.toString()).toBe('92');
    const event = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { source_kind: 'insurer_adjudication', source_id: result.body.data.id } });
    await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 50 });
    const journal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: event.id } });
    const lines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: journal.id } });
    const loss = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: { organization_id: ctx.organizationId, book_id: bookId, source_mapping: 'operating_expense' } } });
    const insurerAr = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: { organization_id: ctx.organizationId, book_id: bookId, source_mapping: 'insurer_receivable' } } });
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: loss.id, debit_minor: 9200n, credit_minor: 0n }),
      expect.objectContaining({ account_id: insurerAr.id, debit_minor: 0n, credit_minor: 9200n }),
    ]));
    expect(lines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(9200n);
    expect(lines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(9200n);
  });

  it('reprices a denied invoice line with a tax-aware credit note and balanced deferred-service reversal', async () => {
    const invoiceId = await makeInvoice();
    const invoiceItem = await prisma.invoiceItem.findFirstOrThrow({ where: { invoice_id: invoiceId } });
    const result = await adjudicate(ctx.accountant.token, invoiceId, 'reprice_service', '23.00', `adj-reprice-${crypto.randomUUID()}`, invoiceItem.id);
    expect(result.status).toBe(201);
    expect(result.body.data.credit_note_id).toBeTruthy();
    const creditNote = await prisma.creditNote.findUniqueOrThrow({ where: { id: result.body.data.credit_note_id } });
    expect(creditNote.insurer_amount.toString()).toBe('23');
    expect(creditNote.insurer_tax.toString()).toBe('3');
    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    expect(invoice.insurer_balance.toString()).toBe('69');
    expect(invoice.credit_insurer.toString()).toBe('23');
    const event = await prisma.accountingSourceEvent.findFirstOrThrow({ where: {
      source_kind: 'insurer_adjudication', source_id: result.body.data.id, event_kind: 'decision',
    } });
    expect(event.payload).toMatchObject({ decision: 'reprice_service', credit_note_id: creditNote.id,
      recognized_minor: '0', deferred_minor: '2000', tax_minor: '300', amount_minor: '2300' });
    await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe('posted');
    const journal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: event.id } });
    const lines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: journal.id } });
    const deferred = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: { organization_id: ctx.organizationId, book_id: bookId, source_mapping: 'deferred_service' } } });
    const tax = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: { organization_id: ctx.organizationId, book_id: bookId, source_mapping: 'tax_payable' } } });
    const insurerAr = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: { organization_id: ctx.organizationId, book_id: bookId, source_mapping: 'insurer_receivable' } } });
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: deferred.id, debit_minor: 2000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: tax.id, debit_minor: 300n, credit_minor: 0n }),
      expect.objectContaining({ account_id: insurerAr.id, debit_minor: 0n, credit_minor: 2300n }),
    ]));
    expect(lines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(2300n);
    expect(lines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(2300n);
  });

  it('posts a tax-bearing retained patient credit and applies part of it without new revenue or cash', async () => {
    const sourceId = await makeInvoice();
    const source = await prisma.invoice.findUniqueOrThrow({ where: { id: sourceId } });
    expect(source.patient_total.toString()).toBe('23');
    const receipt = await request(app).post(`/api/v1/invoices/${sourceId}/payments`).set(bearer(ctx.accountant.token))
      .send({ amount: '23.00', payment_method: 'cash' });
    expect(receipt.status).toBe(201);
    const note = await request(app).post(`/api/v1/invoices/${sourceId}/credit-notes`).set(bearer(ctx.accountant.token))
      .send({ reason: 'Retain eligible refund for future treatment', patient_amount: '23.00' });
    if (note.status !== 201) throw new Error(JSON.stringify(note.body));
    expect(note.body.data.patient_tax).toBe('3.00');
    const retainedSource = await prisma.invoice.findUniqueOrThrow({ where: { id: sourceId } });
    expect(retainedSource.patient_balance.toString()).toBe('-23');
    const destination = await request(app).post('/api/v1/invoices').set(bearer(ctx.accountant.token))
      .send({ patient_id: source.patient_id, items: [{ description: 'Future service', unit_price: '20.00' }] });
    expect(destination.status).toBe(201);
    expect((await request(app).put(`/api/v1/invoices/${destination.body.data.id}`).set(bearer(ctx.accountant.token)).send({ bill_as: 'cash' })).status).toBe(200);
    expect((await request(app).post(`/api/v1/invoices/${destination.body.data.id}/issue`).set(bearer(ctx.accountant.token)).send({})).status).toBe(200);
    const target = await prisma.invoice.findUniqueOrThrow({ where: { id: destination.body.data.id } });
    expect(target.patient_balance.toString()).toBe('23');
    const application = await request(app).post(`/api/v1/invoices/${sourceId}/settlements`).set(bearer(ctx.accountant.token))
      .set('Idempotency-Key', `credit-apply-${crypto.randomUUID()}`).send({
        source: { kind: 'existing_credit', reason: 'Apply retained amount to eligible treatment invoice' },
        disposition: { kind: 'apply', invoice_id: destination.body.data.id, amount: '10.00' },
      });
    if (application.status !== 201) throw new Error(JSON.stringify(application.body));
    const events = await prisma.accountingSourceEvent.findMany({ where: { organization_id: ctx.organizationId, source_kind: 'invoice',
      source_id: sourceId, event_kind: 'movement' }, orderBy: { source_version: 'asc' } });
    expect(events.map((event) => (event.payload as { movement_kind: string }).movement_kind)).toEqual(['credit_note', 'credit_application']);
    expect(events[1].predecessor_id).toBe(events[0].id);
    await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 100 });
    const processed = await prisma.accountingSourceEvent.findMany({ where: { id: { in: events.map((event) => event.id) } }, orderBy: { source_version: 'asc' } });
    if (processed.some((event) => event.status !== 'posted')) throw new Error(JSON.stringify(processed.map((event) => ({ status: event.status, error: event.last_error_code, payload: event.payload }))));
    const journals = await Promise.all(events.map((event) => prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: event.id } })));
    const [creditLines, applicationLines] = await Promise.all(journals.map((journal) => prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: journal.id } })));
    const account = async (source_mapping: string) => prisma.accountingAccount.findUniqueOrThrow({ where: {
      organization_id_book_id_source_mapping: { organization_id: ctx.organizationId, book_id: bookId, source_mapping: source_mapping as never },
    } });
    const [deferred, tax, creditPayable, cash, receivable] = await Promise.all(['deferred_service', 'tax_payable', 'credit_payable', 'cash_drawer', 'patient_receivable'].map(account));
    expect(creditLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: deferred.id, debit_minor: 2000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: tax.id, debit_minor: 300n, credit_minor: 0n }),
      expect.objectContaining({ account_id: creditPayable.id, debit_minor: 0n, credit_minor: 2300n }),
    ]));
    expect(applicationLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: creditPayable.id, debit_minor: 1000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: receivable.id, debit_minor: 0n, credit_minor: 1000n }),
    ]));
    for (const lines of [creditLines, applicationLines]) {
      expect(lines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(lines.reduce((sum, line) => sum + line.credit_minor, 0n));
    }
    expect(creditLines.some((line) => line.account_id === cash.id)).toBe(false);
    expect(await prisma.accountingJournalLine.aggregate({ where: { journal_id: { in: journals.map((journal) => journal.id) }, account_id: creditPayable.id },
      _sum: { debit_minor: true, credit_minor: true } })).toMatchObject({ _sum: { debit_minor: 1000n, credit_minor: 2300n } });
  });

  it('rejects an amount above remaining insurer receivable, unauthorized users and cross-branch invoice access', async () => {
    const invoiceId = await makeInvoice();
    const url = `insurer-payments/adjudications/${invoiceId}`;
    const amount = { decision: 'transfer_to_patient', amount: '93.00', payer_reason: 'Contract denial reason', contract_reference: 'Schedule A' };
    expect((await post(ctx.accountant.token, url, amount, `adj-excess-${crypto.randomUUID()}`)).status).toBe(422);
    expect((await post(assistant.token, url, { ...amount, amount: '10.00' }, `adj-noauth-${crypto.randomUUID()}`)).status).toBe(403);
    expect((await post(ctx.accountant.token, 'insurer-payments/adjudications/6f1d2c3b-0000-4000-8000-000000000000', { ...amount, amount: '10.00' }, `adj-missing-${crypto.randomUUID()}`)).status).toBe(404);
    const branchInvoice = await makeInvoice();
    const neighbor = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Other denial branch', code: 'ADJ-OTHER' } });
    await prisma.invoice.update({ where: { id: branchInvoice }, data: { branch_id: neighbor.id } });
    const clerk = await createUserWithRoles(app, ctx, ['receptionist']);
    const role = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Denial clerk', slug: 'denial_clerk' } });
    const permission = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'invoices', action: 'update' } } });
    await prisma.rolePermission.create({ data: { role_id: role.id, permission_id: permission.id, scope: 'all' } });
    await prisma.userRole.create({ data: { user_id: clerk.userId, role_id: role.id } });
    expect((await adjudicate(clerk.token, branchInvoice, 'transfer_to_patient', '10.00', `adj-branch-${crypto.randomUUID()}`)).status).toBe(404);
    const otherOrganization = await prisma.organization.create({ data: {
      name: 'Other adjudication clinic', email: 'other-adjudication@test.clinic', phone: '+966500026997', ...setUpBilling(),
    } });
    const otherBranch = await prisma.branch.create({ data: {
      organization_id: otherOrganization.id, name: 'Other main', code: 'OTHER-MAIN', is_main: true,
    } });
    const otherRoles = await provisionRoles(otherOrganization.id);
    const otherCtx: SeededContext = {
      organizationId: otherOrganization.id, branchId: otherBranch.id, roles: otherRoles,
      roleId: otherRoles.owner, userId: '',
    };
    const otherOwner = await createUserWithRoles(app, otherCtx, ['owner']);
    const otherCompany = await prisma.insuranceCompany.create({ data: { organization_id: otherCtx.organizationId, name: 'Other tenant insurer' } });
    const otherPatient = await prisma.patient.create({ data: {
      branch_id: otherCtx.branchId, patient_number: 'P-ADJ-TENANT', first_name: 'Tenant', last_name: 'Other', phone: '+966500026998',
    } });
    const foreignInvoice = await prisma.invoice.create({ data: {
      organization_id: otherCtx.organizationId, branch_id: otherCtx.branchId, patient_id: otherPatient.id, created_by: otherOwner.userId,
      invoice_number: 'ADJ-FOREIGN-1', invoice_date: new Date(), status: 'issued', insurance_company_id: otherCompany.id,
      subtotal: 100, total: 100, patient_total: 20, insurer_total: 80, patient_balance: 20, insurer_balance: 80, balance: 20,
    } });
    expect((await post(ctx.accountant.token, `insurer-payments/adjudications/${foreignInvoice.id}`, { ...amount, amount: '10.00' }, `adj-tenant-${crypto.randomUUID()}`)).status).toBe(404);
  });

  it('serializes competing denial dispositions so they cannot transfer/write off the same receivable twice', async () => {
    const invoiceId = await makeInvoice();
    const decide = (key: string) => adjudicate(ctx.accountant.token, invoiceId, 'transfer_to_patient', '60.00', key);
    const outcomes = await Promise.all([decide(`adj-race-${crypto.randomUUID()}`), decide(`adj-race-${crypto.randomUUID()}`)]);
    expect(outcomes.map((result) => result.status).sort()).toEqual([201, 422]);
    const rows = await prisma.insurerAdjudication.findMany({ where: { organization_id: ctx.organizationId, invoice_id: invoiceId } });
    expect(rows).toHaveLength(1);
    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    expect(invoice.patient_balance.toString()).toBe('83');
    expect(invoice.insurer_balance.toString()).toBe('32');
    const event = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { source_kind: 'insurer_adjudication', source_id: rows[0].id } });
    await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 50 });
    const journal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: event.id } });
    const lines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: journal.id } });
    expect(lines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(6000n);
    expect(lines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(6000n);
  });

  it('retains a denial event for review instead of posting inside a published accounting period', async () => {
    const invoiceId = await makeInvoice();
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    await prisma.accountingPeriod.upsert({ where: { organization_id_book_id_start_day: { organization_id: ctx.organizationId, book_id: bookId, start_day: start } },
      update: { status: 'published' }, create: { organization_id: ctx.organizationId, book_id: bookId, start_day: start, status: 'published' } });
    const result = await adjudicate(ctx.accountant.token, invoiceId, 'transfer_to_patient', '10.00', `adj-closed-${crypto.randomUUID()}`);
    expect(result.status).toBe(201);
    const event = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { source_kind: 'insurer_adjudication', source_id: result.body.data.id } });
    expect(event.status).toBe('review');
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, event_id: event.id } })).toBe(0);
    await prisma.accountingPeriod.update({ where: { organization_id_book_id_start_day: {
      organization_id: ctx.organizationId, book_id: bookId, start_day: start,
    } }, data: { status: 'open' } });
    await request(app).post(`/api/v1/accounting/events/${event.id}/retry`).set(bearer(ctx.ownerToken)).expect(200);
    await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe('posted');
    const journal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: event.id } });
    const lines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: journal.id } });
    expect(lines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(1000n);
    expect(lines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(1000n);
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, event_id: event.id } })).toBe(1);
  });

  it('recovers a credit-loss denial after reopening a published period', async () => {
    const invoiceId = await makeInvoice();
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    await prisma.accountingPeriod.upsert({ where: { organization_id_book_id_start_day: {
      organization_id: ctx.organizationId, book_id: bookId, start_day: start,
    } }, update: { status: 'published' }, create: { organization_id: ctx.organizationId, book_id: bookId, start_day: start, status: 'published' } });
    const result = await adjudicate(ctx.accountant.token, invoiceId, 'credit_loss', '92.00', `adj-closed-loss-${crypto.randomUUID()}`);
    expect(result.status).toBe(201);
    const event = await prisma.accountingSourceEvent.findFirstOrThrow({ where: {
      organization_id: ctx.organizationId, source_kind: 'insurer_adjudication', source_id: result.body.data.id, event_kind: 'decision',
    } });
    await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe('review');
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, event_id: event.id } })).toBe(0);

    await prisma.accountingPeriod.update({ where: { organization_id_book_id_start_day: {
      organization_id: ctx.organizationId, book_id: bookId, start_day: start,
    } }, data: { status: 'open' } });
    await request(app).post(`/api/v1/accounting/events/${event.id}/retry`).set(bearer(ctx.ownerToken)).expect(200);
    await processAccountingBatch({ now: new Date(Date.now() + 120_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe('posted');
    const journal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: event.id } });
    const lines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: journal.id } });
    expect(lines.reduce((sum, row) => sum + row.debit_minor, 0n)).toBe(9200n);
    expect(lines.reduce((sum, row) => sum + row.credit_minor, 0n)).toBe(9200n);
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, event_id: event.id } })).toBe(1);
  });

  it('holds a tax-bearing patient credit note in a closed period and recovers its frozen tax journal', async () => {
    seq += 1;
    const patient = await prisma.patient.create({ data: {
      branch_id: ctx.branchId, patient_number: `P-CREDIT-CLOSED-${seq}`, first_name: 'Credit', last_name: `Patient${seq}`,
      phone: `+966500027${String(seq).padStart(5, '0')}`,
    } });
    const draft = await request(app).post('/api/v1/invoices').set(bearer(ctx.accountant.token))
      .send({ patient_id: patient.id, items: [{ description: 'Returned service', unit_price: '100.00' }] });
    expect(draft.status).toBe(201);
    const invoiceId = draft.body.data.id as string;
    expect((await request(app).post(`/api/v1/invoices/${invoiceId}/issue`).set(bearer(ctx.accountant.token)).send({})).status).toBe(200);
    await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 50 });
    const receipt = await request(app).post(`/api/v1/invoices/${invoiceId}/payments`).set(bearer(ctx.accountant.token))
      .send({ amount: '115.00', payment_method: 'cash' });
    expect(receipt.status).toBe(201);
    await processAccountingBatch({ now: new Date(Date.now() + 90_000), batchSize: 50 });

    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    await prisma.accountingPeriod.update({ where: { organization_id_book_id_start_day: {
      organization_id: ctx.organizationId, book_id: bookId, start_day: start,
    } }, data: { status: 'published' } });
    const note = await request(app).post(`/api/v1/invoices/${invoiceId}/credit-notes`).set(bearer(ctx.accountant.token))
      .send({ reason: 'Retain the authorized patient credit', patient_amount: '30.00' });
    expect(note.status).toBe(201);
    const event = await prisma.accountingSourceEvent.findFirstOrThrow({ where: {
      organization_id: ctx.organizationId, source_kind: 'invoice', source_id: invoiceId, event_kind: 'movement',
      payload: { path: ['movement_kind'], equals: 'credit_note' },
    } });
    await processAccountingBatch({ now: new Date(Date.now() + 120_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe('review');
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, event_id: event.id } })).toBe(0);

    await prisma.accountingPeriod.update({ where: { organization_id_book_id_start_day: {
      organization_id: ctx.organizationId, book_id: bookId, start_day: start,
    } }, data: { status: 'open' } });
    await request(app).post(`/api/v1/accounting/events/${event.id}/retry`).set(bearer(ctx.ownerToken)).expect(200);
    await processAccountingBatch({ now: new Date(Date.now() + 150_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe('posted');
    const journal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: event.id } });
    const lines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: journal.id } });
    const creditNote = await prisma.creditNote.findUniqueOrThrow({ where: { id: note.body.data.id } });
    expect(creditNote.patient_tax.toString()).toBe('3.91');
    expect(lines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(3000n);
    expect(lines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(3000n);
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, event_id: event.id } })).toBe(1);
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ branch_id: ctx.branchId, debit_minor: 2609n, credit_minor: 0n }),
      expect.objectContaining({ branch_id: ctx.branchId, debit_minor: 391n, credit_minor: 0n }),
      expect.objectContaining({ branch_id: ctx.branchId, debit_minor: 0n, credit_minor: 3000n }),
    ]));
  });

  it('recovers a tax-bearing appeal repricing after its period is reopened', async () => {
    const invoiceId = await makeInvoice();
    const original = await adjudicate(ctx.accountant.token, invoiceId, 'await_appeal', '23.00', `adj-tax-appeal-${crypto.randomUUID()}`);
    expect(original.status).toBe(201);
    const line = await prisma.invoiceItem.findFirstOrThrow({ where: { invoice_id: invoiceId } });
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    await prisma.accountingPeriod.upsert({ where: { organization_id_book_id_start_day: {
      organization_id: ctx.organizationId, book_id: bookId, start_day: start,
    } }, update: { status: 'published' }, create: { organization_id: ctx.organizationId, book_id: bookId, start_day: start, status: 'published' } });

    const outcome = await adjudicate(ctx.accountant.token, invoiceId, 'reprice_service', '23.00', `adj-tax-reprice-${crypto.randomUUID()}`, line.id, original.body.data.id);
    expect(outcome.status).toBe(201);
    const creditNote = await prisma.creditNote.findUniqueOrThrow({ where: { id: outcome.body.data.credit_note_id } });
    expect(creditNote.insurer_tax.toString()).toBe('3');
    const event = await prisma.accountingSourceEvent.findFirstOrThrow({ where: {
      organization_id: ctx.organizationId, source_kind: 'insurer_adjudication', source_id: outcome.body.data.id, event_kind: 'decision',
    } });
    expect(event.payload).toMatchObject({ resolves_adjudication_id: original.body.data.id, decision: 'reprice_service',
      recognized_minor: '0', deferred_minor: '2000', tax_minor: '300', amount_minor: '2300' });
    await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe('review');
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, event_id: event.id } })).toBe(0);

    await prisma.accountingPeriod.update({ where: { organization_id_book_id_start_day: {
      organization_id: ctx.organizationId, book_id: bookId, start_day: start,
    } }, data: { status: 'open' } });
    await request(app).post(`/api/v1/accounting/events/${event.id}/retry`).set(bearer(ctx.ownerToken)).expect(200);
    await processAccountingBatch({ now: new Date(Date.now() + 120_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe('posted');
    const journal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, event_id: event.id } });
    const lines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, journal_id: journal.id } });
    const deferred = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: { organization_id: ctx.organizationId, book_id: bookId, source_mapping: 'deferred_service' } } });
    const tax = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: { organization_id: ctx.organizationId, book_id: bookId, source_mapping: 'tax_payable' } } });
    const insurer = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: { organization_id: ctx.organizationId, book_id: bookId, source_mapping: 'insurer_receivable' } } });
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: deferred.id, debit_minor: 2000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: tax.id, debit_minor: 300n, credit_minor: 0n }),
      expect.objectContaining({ account_id: insurer.id, debit_minor: 0n, credit_minor: 2300n }),
    ]));
    expect(lines.reduce((sum, row) => sum + row.debit_minor, 0n)).toBe(2300n);
    expect(lines.reduce((sum, row) => sum + row.credit_minor, 0n)).toBe(2300n);
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, event_id: event.id } })).toBe(1);
  });
});
