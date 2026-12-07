import request from 'supertest';
import app from '../../src/app';
import { processAccountingBatch } from '../../src/modules/accounting/accounting.processor';
import { bust } from '../../src/modules/entitlement/entitlement.service';
import { bearer } from '../setup/auth';
import { disconnectDb, prisma, resetDb } from '../setup/db';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';

describe('accounting contract and asset schedules', () => {
  let ctx: CycleContext;
  let bookId: string;
  const accounts = new Map<string, string>();
  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    const book = await prisma.accountingBook.create({ data: { organization_id: ctx.organizationId, currency: organization.currency,
      minor_digits: 2, timezone: organization.timezone, fiscal_start_month: 1, cutover_day: new Date('2026-01-01T00:00:00Z'),
      stock_method: 'fifo', activated_at: new Date() } });
    bookId = book.id;
    for (let month = 1; month <= 12; month += 1) await prisma.accountingPeriod.create({ data: { organization_id: ctx.organizationId,
      book_id: book.id, start_day: new Date(Date.UTC(2026, month - 1, 1)), status: 'open' } });
    await prisma.accountingPeriod.create({ data: { organization_id: ctx.organizationId, book_id: book.id, start_day: new Date('2027-01-01T00:00:00Z') } });
    const definitions = [
      ['bank', 'BANK', 'Operating bank', 'asset', 'cash'],
      ['prepaid_expense', 'PREPAID', 'Prepaid expense', 'asset', 'prepaid_expenses'],
      ['supplier_payable', 'SUPPLIER_AP', 'Supplier payable', 'liability', 'payables'],
      ['operating_expense', 'RENT', 'Rent expense', 'expense', 'operating_expenses'],
      ['depreciation_expense', 'DEPR_EXP', 'Depreciation expense', 'expense', 'operating_expenses'],
      ['accumulated_depreciation', 'ACCUM_DEPR', 'Accumulated depreciation', 'asset', 'fixed_assets'],
      [null, 'EQUIPMENT', 'Equipment', 'asset', 'fixed_assets'],
      [null, 'MISC_EXPENSE', 'Miscellaneous expense', 'expense', 'operating_expenses'],
      [null, 'DISPOSAL_GAIN', 'Asset disposal gain', 'revenue', 'other_income'],
      [null, 'DISPOSAL_LOSS', 'Asset disposal loss', 'expense', 'operating_expenses'],
    ] as const;
    for (const [source_mapping, code, name_en, type, statement_key] of definitions) {
      const account = await prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: book.id,
        source_mapping, code, name_en, name_ar: name_en, type, statement_key } });
      accounts.set(code, account.id);
    }
    await prisma.tenantFeatureOverride.create({ data: { organization_id: ctx.organizationId, key: 'core.accounting', enabled: true,
      reason: 'Cost schedule integration test', ends_at: new Date(Date.now() + 86_400_000), set_by: ctx.userId } });
    await bust(ctx.organizationId);
  });
  afterAll(disconnectDb);

  it('posts prepaid and accrual contract schedules, asset acquisition, depreciation, and authorized disposal', async () => {
    const prepaidBody = { branch_id: ctx.branchId, name: 'Three month clinic rent', mode: 'prepaid', start_month: '2026-01',
      end_month: '2026-03', total_minor: '300', expense_account_id: accounts.get('RENT'),
      prepayment_account_id: accounts.get('PREPAID'), funding_account_id: accounts.get('BANK') };
    const prepaidKey = `rent-${crypto.randomUUID()}`;
    const prepaid = await request(app).post('/api/v1/accounting/cost-contracts').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', prepaidKey).send(prepaidBody).expect(200);
    expect(prepaid.body.data.lines.map((line: { amount_minor: string }) => line.amount_minor)).toEqual(['100', '100', '100']);
    const prepaidReplay = await request(app).post('/api/v1/accounting/cost-contracts').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', prepaidKey).send(prepaidBody).expect(200);
    expect(prepaidReplay.body.data).toMatchObject({ id: prepaid.body.data.id, replayed: true });

    const accrual = await request(app).post('/api/v1/accounting/cost-contracts').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `rent-accrual-${crypto.randomUUID()}`).send({ ...prepaidBody, name: 'Unpaid maintenance', mode: 'accrual',
        start_month: '2026-01', end_month: '2026-03', total_minor: '60', prepayment_account_id: undefined, funding_account_id: undefined }).expect(200);
    expect(accrual.body.data.lines.map((line: { amount_minor: string }) => line.amount_minor)).toEqual(['20', '20', '20']);

    const assetBody = { branch_id: ctx.branchId, asset_number: 'CHAIR-001', name: 'Treatment chair', location: 'Room 1',
      asset_account_id: accounts.get('EQUIPMENT'), funding_account_id: accounts.get('BANK'), cost_minor: '600', residual_minor: '0',
      acquired_on: '2026-01-01', in_service_on: '2026-01-01', useful_months: 12 };
    const asset = await request(app).post('/api/v1/accounting/fixed-assets').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `asset-${crypto.randomUUID()}`).send(assetBody).expect(200);
    expect(asset.body.data.schedule_lines).toHaveLength(12);
    expect(asset.body.data.schedule_lines[0]).toMatchObject({ amount_minor: '50', period_start: '2026-01-01T00:00:00.000Z' });

    for (let pass = 0; pass < 3; pass += 1) {
      await processAccountingBatch({ now: new Date(Date.now() + (3_600_000 + pass * 600_000)), batchSize: 50 });
    }
    const eventIds = [prepaid.body.data.payment_event_id, ...prepaid.body.data.lines.map((line: { event_id: string }) => line.event_id),
      ...accrual.body.data.lines.map((line: { event_id: string }) => line.event_id), asset.body.data.acquisition_event_id,
      ...asset.body.data.schedule_lines.map((line: { event_id: string }) => line.event_id)].filter(Boolean);
    const events = await prisma.accountingSourceEvent.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId,
      id: { in: eventIds } } });
    expect(events.length).toBe(20);
    if (events.some((event) => event.status !== 'posted')) throw new Error(JSON.stringify(events.filter((event) => event.status !== 'posted')
      .map((event) => ({ kind: event.event_kind, status: event.status, error: event.last_error_code, attempts: event.attempt_count }))));
    const janReleaseEventId = prepaid.body.data.lines[0].event_id as string;
    const janJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      event_id: janReleaseEventId } });
    const janLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId,
      journal_id: janJournal.id } });
    expect(janLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: accounts.get('RENT'), debit_minor: 100n, credit_minor: 0n }),
      expect.objectContaining({ account_id: accounts.get('PREPAID'), debit_minor: 0n, credit_minor: 100n }),
    ]));
    const janAccrualJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      event_id: accrual.body.data.lines[0].event_id } });
    const janAccrualLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId,
      journal_id: janAccrualJournal.id } });
    expect(janAccrualLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: accounts.get('RENT'), debit_minor: 20n, credit_minor: 0n }),
      expect.objectContaining({ account_id: accounts.get('SUPPLIER_AP'), debit_minor: 0n, credit_minor: 20n }),
    ]));
    const janDepreciationJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      event_id: asset.body.data.schedule_lines[0].event_id } });
    const depreciationLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId,
      journal_id: janDepreciationJournal.id } });
    expect(depreciationLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: accounts.get('DEPR_EXP'), debit_minor: 50n, credit_minor: 0n }),
      expect.objectContaining({ account_id: accounts.get('ACCUM_DEPR'), debit_minor: 0n, credit_minor: 50n }),
    ]));
    expect(depreciationLines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(50n);
    expect(depreciationLines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(50n);

    const disposal = await request(app).post(`/api/v1/accounting/fixed-assets/${asset.body.data.id}/disposal`).set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `dispose-${crypto.randomUUID()}`).send({ disposed_on: '2027-01-15', proceeds_minor: '100',
        cash_account_id: accounts.get('BANK'), gain_account_id: accounts.get('DISPOSAL_GAIN'), loss_account_id: accounts.get('DISPOSAL_LOSS'),
        reason: 'Sell fully depreciated chair' }).expect(200);
    const disposalReplay = await request(app).post(`/api/v1/accounting/fixed-assets/${asset.body.data.id}/disposal`).set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `dispose-replay-${crypto.randomUUID()}`).send({ disposed_on: '2027-01-15', proceeds_minor: '100',
        cash_account_id: accounts.get('BANK'), gain_account_id: accounts.get('DISPOSAL_GAIN'), loss_account_id: accounts.get('DISPOSAL_LOSS'),
        reason: 'Sell fully depreciated chair' }).expect(200);
    expect(disposalReplay.body.data).toMatchObject({ disposal_event_id: disposal.body.data.disposal_event_id, replayed: true });
    for (let pass = 0; pass < 3; pass += 1) {
      await processAccountingBatch({ now: new Date(Date.now() + (120_000 + pass * 60_000)), batchSize: 50 });
    }
    const disposalJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      event_id: disposal.body.data.disposal_event_id } });
    const disposalLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId,
      journal_id: disposalJournal.id } });
    expect(disposalLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: accounts.get('BANK'), debit_minor: 100n, credit_minor: 0n }),
      expect.objectContaining({ account_id: accounts.get('EQUIPMENT'), debit_minor: 0n, credit_minor: 600n }),
      expect.objectContaining({ account_id: accounts.get('ACCUM_DEPR'), debit_minor: 600n, credit_minor: 0n }),
      expect.objectContaining({ account_id: accounts.get('DISPOSAL_GAIN'), debit_minor: 0n, credit_minor: 100n }),
    ]));
    expect(disposalLines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(700n);
    expect(disposalLines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(700n);
    const schedules = await request(app).get('/api/v1/accounting/cost-schedules').set(bearer(ctx.ownerToken)).expect(200);
    expect(schedules.body.data.contracts).toEqual(expect.arrayContaining([expect.objectContaining({ id: prepaid.body.data.id })]));
    expect(schedules.body.data.assets).toEqual(expect.arrayContaining([expect.objectContaining({ id: asset.body.data.id, disposed_on: '2027-01-15T00:00:00.000Z' })]));
  });

  it('requires independent approval for manual detail entries and posts their balanced journal once', async () => {
    const permission = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'accounting', action: 'approve' } } });
    await prisma.rolePermission.create({ data: { organization_id: ctx.organizationId, role_id: ctx.roles.accountant, permission_id: permission.id, scope: 'all' } });
    const body = { branch_id: ctx.branchId, effective_day: '2026-12-01', description: 'Reclassify a clinic asset cost',
      reason: 'Approved month-end reclassification', lines: [
        { account_id: accounts.get('MISC_EXPENSE'), debit_minor: '250', credit_minor: '0' },
        { account_id: accounts.get('EQUIPMENT'), debit_minor: '0', credit_minor: '250' },
      ] };
    const key = `manual-${crypto.randomUUID()}`;
    const prepared = await request(app).post('/api/v1/accounting/manual-entries').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', key).send(body).expect(200);
    expect(prepared.body.data.status).toBe('draft');
    await request(app).post(`/api/v1/accounting/manual-entries/${prepared.body.data.id}/approve`).set(bearer(ctx.ownerToken)).expect(409);
    const approved = await request(app).post(`/api/v1/accounting/manual-entries/${prepared.body.data.id}/approve`)
      .set(bearer(ctx.accountant.token)).expect(200);
    expect(approved.body.data.status).toBe('approved');
    await processAccountingBatch({ now: new Date(Date.now() + 120_000), batchSize: 50 });
    const event = await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: approved.body.data.event_id } });
    expect(event.status).toBe('posted');
    const journal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId, event_id: event.id } });
    expect(journal.approval_id).toBe(ctx.accountant.id);
    const lines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId, journal_id: journal.id } });
    expect(lines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(250n);
    expect(lines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(250n);
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: accounts.get('MISC_EXPENSE'), debit_minor: 250n, credit_minor: 0n }),
      expect.objectContaining({ account_id: accounts.get('EQUIPMENT'), debit_minor: 0n, credit_minor: 250n }),
    ]));
  });
});
