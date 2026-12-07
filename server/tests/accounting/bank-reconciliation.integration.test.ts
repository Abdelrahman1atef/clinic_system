import request from 'supertest';
import app from '../../src/app';
import { processAccountingBatch } from '../../src/modules/accounting/accounting.processor';
import { bust } from '../../src/modules/entitlement/entitlement.service';
import { bearer } from '../setup/auth';
import { disconnectDb, prisma, resetDb } from '../setup/db';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';

describe('persisted bank statement reconciliation', () => {
  let ctx: CycleContext;
  let bankId: string;
  let miscAssetId: string;
  let depreciationExpenseId: string;
  let accumulatedDepreciationId: string;
  let processorAccountId: string;
  let processingFeeId: string;
  let bookId: string;
  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    const book = await prisma.accountingBook.create({ data: { organization_id: ctx.organizationId, currency: organization.currency, minor_digits: 2,
      timezone: organization.timezone, fiscal_start_month: 1, cutover_day: new Date('2026-01-01T00:00:00Z'), stock_method: 'fifo', activated_at: new Date() } });
    bookId = book.id;
    await prisma.tenantFeatureOverride.create({ data: { organization_id: ctx.organizationId, key: 'core.accounting', enabled: true,
      reason: 'Bank reconciliation integration test', ends_at: new Date(Date.now() + 86_400_000), set_by: ctx.userId } });
    const approval = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'accounting', action: 'approve' } } });
    await prisma.rolePermission.create({ data: { role_id: ctx.roles.accountant, permission_id: approval.id, scope: 'all' } });
    await bust(ctx.organizationId);
    await prisma.accountingPeriod.create({ data: { organization_id: ctx.organizationId, book_id: book.id, start_day: new Date('2026-01-01T00:00:00Z') } });
    bankId = (await prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: book.id, code: 'BANK', name_en: 'Bank', name_ar: 'البنك',
      type: 'asset', source_mapping: 'bank', statement_key: 'cash' } })).id;
    miscAssetId = (await prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: book.id, code: 'EQUIPMENT', name_en: 'Equipment', name_ar: 'معدات',
      type: 'asset', source_mapping: null, statement_key: 'fixed_assets' } })).id;
    depreciationExpenseId = (await prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: book.id, code: 'DEPR_EXP', name_en: 'Depreciation expense', name_ar: 'مصروف الإهلاك',
      type: 'expense', source_mapping: 'depreciation_expense', statement_key: 'operating_expenses' } })).id;
    accumulatedDepreciationId = (await prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: book.id, code: 'ACCUM_DEPR', name_en: 'Accumulated depreciation', name_ar: 'مجمع الإهلاك',
      type: 'asset', source_mapping: 'accumulated_depreciation', statement_key: 'fixed_assets' } })).id;
    processorAccountId = (await prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: book.id, code: 'PROCESSOR', name_en: 'Processor clearing', name_ar: 'مقاصة المعالج',
      type: 'asset', source_mapping: 'processor_clearing', statement_key: 'cash' } })).id;
    processingFeeId = (await prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: book.id, code: 'PROCESSOR_FEE', name_en: 'Processing fees', name_ar: 'رسوم المعالجة',
      type: 'expense', source_mapping: 'processing_fee_expense', statement_key: 'operating_expenses' } })).id;
  }, 120_000);
  afterAll(async () => { await disconnectDb(); });

  it('imports idempotently and reconciles one statement line to multiple posted journal movements without overmatching', async () => {
    const first = await request(app).post('/api/v1/accounting/fixed-assets').set(bearer(ctx.ownerToken)).set('Idempotency-Key', 'reconcile-asset-500')
      .send({ branch_id: ctx.branchId, asset_number: 'RECON-500', name: 'Reconciliation fixture 500', location: 'Room 1', asset_account_id: miscAssetId,
        funding_account_id: bankId, cost_minor: '500', residual_minor: '0', acquired_on: '2026-01-05', in_service_on: '2026-01-05', useful_months: 12 }).expect(200);
    const second = await request(app).post('/api/v1/accounting/fixed-assets').set(bearer(ctx.ownerToken)).set('Idempotency-Key', 'reconcile-asset-200')
      .send({ branch_id: ctx.branchId, asset_number: 'RECON-200', name: 'Reconciliation fixture 200', location: 'Room 1', asset_account_id: miscAssetId,
        funding_account_id: bankId, cost_minor: '200', residual_minor: '0', acquired_on: '2026-01-05', in_service_on: '2026-01-05', useful_months: 12 }).expect(200);
    await processAccountingBatch({ batchSize: 50 });
    const journals = await prisma.accountingJournal.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId,
      event_id: { in: [first.body.data.acquisition_event_id, second.body.data.acquisition_event_id] } } });
    const bankLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId,
      journal_id: { in: journals.map((journal) => journal.id) }, account_id: bankId } });
    expect(bankLines.map((line) => line.credit_minor).sort()).toEqual([200n, 500n]);

    const csv = 'date,amount,transaction_id,reference\n2026-01-05,-7.00,bank-tx-reconcile-1,Equipment purchase';
    const imported = await request(app).post('/api/v1/accounting/bank-statements').set(bearer(ctx.ownerToken)).send({ account_id: bankId, statement_ref: 'jan-statement-1', csv }).expect(201);
    expect(imported.body.data).toMatchObject({ replayed: false, lines: [{ line_number: 2, amount_minor: '-700', status: 'unmatched' }] });
    const replay = await request(app).post('/api/v1/accounting/bank-statements').set(bearer(ctx.ownerToken)).send({ account_id: bankId, statement_ref: 'jan-statement-1', csv }).expect(201);
    expect(replay.body.data).toMatchObject({ id: imported.body.data.id, replayed: true });
    await request(app).post('/api/v1/accounting/bank-statements').set(bearer(ctx.ownerToken))
      .send({ account_id: bankId, statement_ref: 'overlap-statement', csv }).expect(409);

    const lineId = imported.body.data.lines[0].id;
    const candidates = await request(app).get(`/api/v1/accounting/bank-statement-lines/${lineId}/candidates`).set(bearer(ctx.ownerToken)).expect(200);
    expect(candidates.body.data.map((row: { journal_line_id: string }) => row.journal_line_id).sort()).toEqual(bankLines.map((line) => line.id).sort());
    const badDirection = await request(app).post(`/api/v1/accounting/bank-statement-lines/${lineId}/matches`).set(bearer(ctx.ownerToken))
      .send({ allocations: [{ journal_line_id: bankLines[0].id, amount_minor: '701' }] });
    if (![409, 422].includes(badDirection.status)) throw new Error(JSON.stringify(badDirection.body));
    const matched = await request(app).post(`/api/v1/accounting/bank-statement-lines/${lineId}/matches`).set(bearer(ctx.ownerToken))
      .send({ allocations: bankLines.map((line) => ({ journal_line_id: line.id, amount_minor: line.credit_minor.toString() })) })
      .expect((response) => { if (response.status !== 200) throw new Error(JSON.stringify(response.body)); });
    expect(matched.body.data).toMatchObject({ status: 'matched', matched_minor: '700', amount_minor: '700' });
    const rows = await request(app).get(`/api/v1/accounting/bank-statements/${imported.body.data.id}/lines`).set(bearer(ctx.ownerToken)).expect(200);
    expect(rows.body.data[0]).toMatchObject({ status: 'matched', amount_minor: '-700', matched_minor: '700' });
    expect(await prisma.bankReconciliationMatch.count({ where: { organization_id: ctx.organizationId, book_id: bookId } })).toBe(2);

    const processorCsv = 'date,amount,transaction_id,reference\n2026-01-05,-1.00,processor-fee-1,Processor fee';
    const processorStatement = await request(app).post('/api/v1/accounting/bank-statements').set(bearer(ctx.ownerToken))
      .send({ account_id: processorAccountId, statement_ref: 'processor-jan', csv: processorCsv }).expect(201);
    const fee = await request(app).post('/api/v1/accounting/processor-fees').set(bearer(ctx.ownerToken)).set('Idempotency-Key', 'processor-fee-jan-1')
      .send({ branch_id: ctx.branchId, effective_day: '2026-01-05', processor_account_id: processorAccountId, fee_account_id: processingFeeId,
        amount_minor: '100', reference: 'processor-fee-1', reason: 'Processor fee per imported statement processor-jan' }).expect(200);
    await request(app).post(`/api/v1/accounting/manual-entries/${fee.body.data.id}/approve`).set(bearer(ctx.ownerToken)).expect(409);
    const approvedFee = await request(app).post(`/api/v1/accounting/manual-entries/${fee.body.data.id}/approve`).set(bearer(ctx.accountant.token)).expect(200);
    await processAccountingBatch({ batchSize: 50 });
    const feeJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { event_id: approvedFee.body.data.event_id } });
    const feeJournalLines = await prisma.accountingJournalLine.findMany({ where: { journal_id: feeJournal.id }, orderBy: { id: 'asc' } });
    const feeAmounts = new Map(feeJournalLines.map((line) => [line.account_id, `${line.debit_minor}:${line.credit_minor}`]));
    expect(feeAmounts.get(processingFeeId)).toBe('100:0');
    expect(feeAmounts.get(processorAccountId)).toBe('0:100');
    const processorLine = processorStatement.body.data.lines[0];
    const feeMatch = await request(app).post(`/api/v1/accounting/bank-statement-lines/${processorLine.id}/matches`).set(bearer(ctx.ownerToken))
      .send({ allocations: [{ journal_line_id: feeJournalLines.find((line) => line.account_id === processorAccountId)!.id, amount_minor: '100' }] }).expect(200);
    expect(feeMatch.body.data).toMatchObject({ status: 'matched', matched_minor: '100', amount_minor: '100' });
  }, 180_000);
});
