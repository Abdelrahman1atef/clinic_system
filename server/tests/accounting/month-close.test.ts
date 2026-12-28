import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { disconnectDb, prisma, resetDb } from '../setup/db';
import { ADMIN_PASSWORD, bearer, createUserWithRoles, loginAs } from '../setup/auth';
import { bust } from '../../src/modules/entitlement/entitlement.service';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { createHash, randomUUID } from 'node:crypto';
import appDb from '../../src/config/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { captureAccountingSource, postAccountingSource } from '../../src/modules/accounting/accounting.service';
import { holdAccountingPeriods } from '../../src/modules/accounting/period-lock';
import { publishAccountingPeriod } from '../../src/modules/accounting/period-close.service';
import { financialStatement } from '../../src/modules/accounting/financial-reports.service';
import type { Prisma } from '@prisma/client';

describe('accounting period publication', () => {
  let ctx: CycleContext; let bookId: string;
  beforeAll(async () => {
    await resetDb(); ctx = await seedCycleContext(app);
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    const book = await prisma.accountingBook.create({ data: { organization_id: ctx.organizationId, currency: organization.currency,
      minor_digits: 2, timezone: organization.timezone, fiscal_start_month: 1, cutover_day: new Date('2026-01-01'), stock_method: 'fifo', activated_at: new Date() } });
    bookId = book.id;
    await prisma.tenantFeatureOverride.create({ data: { organization_id: ctx.organizationId, key: 'core.accounting', enabled: true,
      reason: 'period publication integration test', ends_at: new Date(Date.now() + 86_400_000), set_by: ctx.userId } });
    const readPermission = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'accounting', action: 'read' } } });
    await prisma.rolePermission.create({ data: { organization_id: ctx.organizationId, role_id: ctx.roles.accountant, permission_id: readPermission.id, scope: 'all' } });
    await bust(ctx.organizationId);
    await prisma.accountingPeriod.createMany({ data: [
      { organization_id: ctx.organizationId, book_id: bookId, start_day: new Date('2026-01-01') },
      { organization_id: ctx.organizationId, book_id: bookId, start_day: new Date('2026-02-01'), status: 'published' },
    ] });
  }, 120_000);
  afterAll(disconnectDb);

  it('publishes an immutable close snapshot, preserves its revision and forces dependent review on Owner reopen', async () => {
    const checklist = await request(app).get('/api/v1/accounting/periods/checklist?month_start=2026-01-01').set(bearer(ctx.ownerToken)).expect(200);
    expect(checklist.body.data).toMatchObject({ ready: true, pending_events: 0, review_events: 0, unbalanced_journals: 0,
      unreconciled_bank_lines: 0, unresolved_cash_differences: 0, pending_approvals: 0 });
    const closed = await request(app).post('/api/v1/accounting/periods/close').set(bearer(ctx.ownerToken)).send({ month_start: '2026-01-01' }).expect(200);
    expect(closed.body.data).toMatchObject({ status: 'published', revision: 1, journal_count: 0, source_event_count: 0, accounts: [] });
    const publication = await prisma.accountingPeriodPublication.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId } });
    await expect(prisma.accountingPeriodPublication.update({ where: { id: publication.id }, data: { snapshot_hash: 'tampered' } })).rejects.toThrow();
    await request(app).post('/api/v1/accounting/periods/reopen').set(bearer(ctx.ownerToken))
      .send({ month_start: '2026-01-01', reason: 'Correct a verified close issue' }).expect(200);
    const jan = await prisma.accountingPeriod.findUniqueOrThrow({ where: { organization_id_book_id_start_day: {
      organization_id: ctx.organizationId, book_id: bookId, start_day: new Date('2026-01-01') } } });
    const feb = await prisma.accountingPeriod.findUniqueOrThrow({ where: { organization_id_book_id_start_day: {
      organization_id: ctx.organizationId, book_id: bookId, start_day: new Date('2026-02-01') } } });
    expect(jan.status).toBe('open'); expect(feb.status).toBe('in_review');
    expect(await prisma.accountingPeriodPublication.count({ where: { id: publication.id } })).toBe(1);
    expect(await prisma.accountingPeriodReopen.count({ where: { organization_id: ctx.organizationId } })).toBe(1);
  });

  // 079 WP-16 T101-02: the shelves against the branch balance is a blocker on the close, with its rows named, and never an adjusting entry. A close that
  // wrote the difference away would destroy the only record that the detail and the balance had stopped agreeing.
  it('refuses to close on a difference between the shelves and the branch balance, and names the rows', async () => {
    const item = await prisma.accountingStockItem.create({ data: { organization_id: ctx.organizationId, book_id: bookId,
      sku: 'CLOSE-DRIFT-1', name: 'Drift item', unit: 'unit' } });
    await prisma.accountingStockBalance.create({ data: { organization_id: ctx.organizationId, book_id: bookId, branch_id: ctx.branchId,
      item_id: item.id, quantity_milli: 5000n } });

    const drifted = await request(app).get('/api/v1/accounting/periods/checklist?month_start=2026-01-01').set(bearer(ctx.ownerToken)).expect(200);
    expect(drifted.body.data).toMatchObject({ ready: false, stock_allocation_differences: 1 });
    // 079 T102-01: the row grew a held quantity and a finding; this stock is on no shelf and nothing is held, so it is an allocation finding.
    expect(drifted.body.data.stock_allocation_rows).toEqual([{ item_id: item.id, branch_id: ctx.branchId,
      balance_milli: '5000', allocated_milli: '0', held_milli: '0', difference_milli: '5000', excess_held_milli: '0', finding: 'allocation' }]);
    const refused = await request(app).post('/api/v1/accounting/periods/close').set(bearer(ctx.ownerToken)).send({ month_start: '2026-01-01' });
    expect(refused.status).toBe(409);

    // Putting the stock on a shelf is what clears it - the reconciliation reports, the operator decides, and nothing writes an adjusting row on its own.
    const location = await prisma.storageLocation.create({ data: { organization_id: ctx.organizationId,
      warehouse_id: (await prisma.warehouse.create({ data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, code: 'DRIFT', name: 'Drift warehouse' } })).id,
      code: 'D1', name: 'Drift shelf' } });
    await prisma.accountingStockAllocation.create({ data: { organization_id: ctx.organizationId, book_id: bookId, branch_id: ctx.branchId,
      item_id: item.id, storage_location_id: location.id, quantity_milli: 5000n } });
    const cleared = await request(app).get('/api/v1/accounting/periods/checklist?month_start=2026-01-01').set(bearer(ctx.ownerToken)).expect(200);
    expect(cleared.body.data).toMatchObject({ stock_allocation_differences: 0, stock_allocation_rows: [] });
  });

  function sourceEvidence(month: string) {
    const payload = { branch_id: ctx.branchId, amount_minor: '1' };
    return { organization_id: ctx.organizationId, book_id: bookId, source_kind: 'close_race', source_id: randomUUID(),
      event_kind: 'movement', source_version: 1, predecessor_id: null, effective_day: new Date(`${month}T12:00:00Z`), payload,
      payload_hash: createHash('sha256').update(JSON.stringify(payload)).digest('hex') };
  }

  it('when source capture owns the shared lock first, close waits and rejects the committed pending event', async () => {
    const month = '2026-03-01';
    await prisma.accountingPeriod.create({ data: { organization_id: ctx.organizationId, book_id: bookId, start_day: new Date(month) } });
    let captured!: () => void; let release!: () => void;
    const hasCaptured = new Promise<void>((resolve) => { captured = resolve; });
    const mayCommit = new Promise<void>((resolve) => { release = resolve; });
    const source = runAsOrganization(ctx.organizationId, () => appDb.$transaction(async (tx) => {
      await captureAccountingSource(tx, sourceEvidence(month)); captured(); await mayCommit;
    }));
    await hasCaptured;
    const close = runAsOrganization(ctx.organizationId, () => appDb.$transaction((tx) =>
      publishAccountingPeriod(tx, { organizationId: ctx.organizationId, bookId, start: month, actorId: ctx.userId }),
    ));
    await new Promise((resolve) => setTimeout(resolve, 40)); release(); await source;
    await expect(close).rejects.toMatchObject({ status: 409, messageKey: 'accounting.period_close_checks_failed' });
    expect(await prisma.accountingSourceEvent.count({ where: { organization_id: ctx.organizationId, book_id: bookId,
      effective_day: { gte: new Date(`${month}T00:00:00Z`), lt: new Date('2026-04-01T00:00:00Z') } } })).toBe(1);
    expect((await prisma.accountingPeriod.findUniqueOrThrow({ where: { organization_id_book_id_start_day: {
      organization_id: ctx.organizationId, book_id: bookId, start_day: new Date(month) } } })).status).toBe('open');
  });

  it('when close owns the exclusive lock first, later source capture is committed to review', async () => {
    const month = '2026-04-01';
    const period = await prisma.accountingPeriod.create({ data: { organization_id: ctx.organizationId, book_id: bookId, start_day: new Date(month) } });
    let locked!: () => void; let release!: () => void;
    const hasLock = new Promise<void>((resolve) => { locked = resolve; });
    const mayClose = new Promise<void>((resolve) => { release = resolve; });
    const close = runAsOrganization(ctx.organizationId, () => appDb.$transaction(async (tx) => {
      await holdAccountingPeriods(tx, bookId, [month], 'exclusive'); locked(); await mayClose;
      return publishAccountingPeriod(tx, { organizationId: ctx.organizationId, bookId, start: month, actorId: ctx.userId });
    }));
    await hasLock;
    const source = runAsOrganization(ctx.organizationId, () => appDb.$transaction((tx) => captureAccountingSource(tx, sourceEvidence(month))));
    await new Promise((resolve) => setTimeout(resolve, 40)); release();
    await expect(close).resolves.toMatchObject({ status: 'published', revision: 1 });
    await expect(source).resolves.toMatchObject({ status: 'review' });
    expect(period.status).toBe('open');
  });

  it('keeps a month provisional until a cash custody difference is resolved', async () => {
    const month = '2026-05-01';
    await prisma.accountingPeriod.create({ data: { organization_id: ctx.organizationId, book_id: bookId, start_day: new Date(month) } });
    const count = await prisma.cashCount.create({ data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, cashier_id: ctx.userId,
      counted_by: ctx.userId, counted_at: new Date('2026-05-20T12:00:00Z'), period_from: new Date('2026-05-01T00:00:00Z'), is_baseline: false,
      opening_amount: '10', cash_received: '0', cash_refunded: '0', expected_amount: '10', counted_amount: '9', handed_over_amount: '0',
      float_amount: '9', difference: '-1' } });
    const before = await request(app).get(`/api/v1/accounting/periods/checklist?month_start=${month}`).set(bearer(ctx.ownerToken)).expect(200);
    expect(before.body.data).toMatchObject({ ready: false, unresolved_cash_differences: 1 });
    await prisma.cashCount.update({ where: { id: count.id }, data: { resolution: 'accepted', resolved_by: ctx.userId, resolved_at: new Date(), resolution_note: 'Reviewed and accepted' } });
    const after = await request(app).get(`/api/v1/accounting/periods/checklist?month_start=${month}`).set(bearer(ctx.ownerToken)).expect(200);
    expect(after.body.data).toMatchObject({ ready: true, unresolved_cash_differences: 0 });
  });

  it('preserves the original report snapshot and publishes a distinct restatement revision', async () => {
    const month = '2026-06-01';
    await prisma.accountingPeriod.create({ data: { organization_id: ctx.organizationId, book_id: bookId, start_day: new Date(month) } });
    const cash = await prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: bookId, code: 'RST-CASH', name_en: 'Restatement cash',
      name_ar: 'نقد إعادة العرض', type: 'asset', statement_key: 'cash' } });
    const revenue = await prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: bookId, code: 'RST-REV', name_en: 'Restatement revenue',
      name_ar: 'إيراد إعادة العرض', type: 'revenue', statement_key: 'service_revenue' } });
    const post = async (sourceId: string, amount: bigint) => {
      const payload = { branch_id: ctx.branchId, amount_minor: amount.toString() };
      const event = await runAsOrganization(ctx.organizationId, () => appDb.$transaction(async (tx) => {
        const source = await captureAccountingSource(tx, { organization_id: ctx.organizationId, book_id: bookId, source_kind: 'restatement_fixture', source_id: sourceId,
          event_kind: 'movement', source_version: 1, predecessor_id: null, effective_day: new Date('2026-06-25T12:00:00Z'), payload,
          payload_hash: createHash('sha256').update(JSON.stringify(payload)).digest('hex') });
        await postAccountingSource(tx, { organizationId: ctx.organizationId, bookId, eventId: source.id, payloadHash: source.payload_hash,
          postingMonth: month, actorId: ctx.userId, lines: [
            { accountId: cash.id, branchId: ctx.branchId, debitMinor: amount, creditMinor: 0n },
            { accountId: revenue.id, branchId: ctx.branchId, debitMinor: 0n, creditMinor: amount },
          ] });
      }));
      return event;
    };
    await post(randomUUID(), 1000n);
    await request(app).post('/api/v1/accounting/periods/close').set(bearer(ctx.ownerToken)).send({ month_start: month }).expect(200);
    const period = await prisma.accountingPeriod.findUniqueOrThrow({ where: { organization_id_book_id_start_day: {
      organization_id: ctx.organizationId, book_id: bookId, start_day: new Date(month) } } });
    const revisionOne = await prisma.accountingPeriodPublication.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId, period_id: period.id } });
    expect(revisionOne.revision).toBe(1);
    const snapshotOne = JSON.parse(JSON.stringify(revisionOne.snapshot));

    await request(app).post('/api/v1/accounting/periods/reopen').set(bearer(ctx.ownerToken)).send({ month_start: month, reason: 'Restate supported source evidence' }).expect(200);
    await post(randomUUID(), 250n);
    await request(app).post('/api/v1/accounting/periods/close').set(bearer(ctx.ownerToken)).send({ month_start: month }).expect(200);
    const publications = await prisma.accountingPeriodPublication.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId, period_id: period.id }, orderBy: { revision: 'asc' } });
    expect(publications.map((publication) => publication.revision)).toEqual([1, 2]);
    expect(publications[0].snapshot).toEqual(snapshotOne);
    expect(publications[1].snapshot_hash).not.toBe(publications[0].snapshot_hash);
    expect(publications[1].snapshot).toMatchObject({ journal_count: 2, source_event_count: 2,
      accounts: expect.arrayContaining([expect.objectContaining({ account_id: cash.id, debit_minor: '1250', credit_minor: '0' }),
        expect.objectContaining({ account_id: revenue.id, debit_minor: '0', credit_minor: '1250' })]) });
    const report = await request(app).get('/api/v1/accounting/reports/income_statement?from=2026-06-01&through=2026-06-30').set(bearer(ctx.ownerToken)).expect(200);
    expect(report.body.data.totals).toMatchObject({ net_earned_revenue_minor: '1250', net_profit_minor: '1250' });
  });

  it('reports posted journals consistently in trial balance, P&L, balance sheet and CSV', async () => {
    const cash = await prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: bookId, code: 'RPT-CASH', name_en: 'Report cash',
      name_ar: 'نقد التقرير', type: 'asset', statement_key: 'cash', source_mapping: 'bank' } });
    const revenue = await prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: bookId, code: 'RPT-REV', name_en: 'Report revenue',
      name_ar: 'إيراد التقرير', type: 'revenue', statement_key: 'service_revenue' } });
    const payload = { branch_id: ctx.branchId, amount_minor: '1250' };
    const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const event = await runAsOrganization(ctx.organizationId, () => appDb.$transaction(async (tx) => {
      const source = await captureAccountingSource(tx, { organization_id: ctx.organizationId, book_id: bookId, source_kind: 'report_fixture', source_id: randomUUID(),
        event_kind: 'movement', source_version: 1, predecessor_id: null, effective_day: new Date('2026-05-25T12:00:00Z'), payload, payload_hash: payloadHash });
      await postAccountingSource(tx, { organizationId: ctx.organizationId, bookId, eventId: source.id, payloadHash,
        postingMonth: '2026-05-01', actorId: ctx.userId, lines: [
          { accountId: cash.id, branchId: ctx.branchId, debitMinor: 1250n, creditMinor: 0n },
          { accountId: revenue.id, branchId: ctx.branchId, debitMinor: 0n, creditMinor: 1250n },
        ] });
      return source;
    }));
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, book_id: bookId, event_id: event.id } })).toBe(1);
    const trial = await request(app).get('/api/v1/accounting/reports/trial_balance?through=2026-05-31').set(bearer(ctx.ownerToken)).expect(200);
    expect(trial.body.data.totals).toMatchObject({ debit_minor: '1250', credit_minor: '1250' });
    const pnl = await request(app).get('/api/v1/accounting/reports/income_statement?from=2026-05-01&through=2026-05-31').set(bearer(ctx.ownerToken)).expect(200);
    expect(pnl.body.data.totals).toMatchObject({ net_earned_revenue_minor: '1250', expenses_minor: '0', net_profit_minor: '1250', net_margin_basis_points: '10000' });
    const balance = await request(app).get('/api/v1/accounting/reports/balance_sheet?through=2026-05-31').set(bearer(ctx.ownerToken)).expect(200);
    expect(balance.body.data.totals).toMatchObject({ assets_minor: '1250', liabilities_minor: '0', equity_minor: '1250' });
    const cashFlow = await runAsOrganization(ctx.organizationId, () => appDb.$transaction((tx) => financialStatement(tx, { organizationId: ctx.organizationId,
      bookId, kind: 'direct_cash_flow', from: '2026-05-01', through: '2026-05-31', branchIds: undefined, language: 'en' })));
    expect(cashFlow.totals).toMatchObject({ operating_minor: '1250', investing_minor: '0', financing_minor: '0' });
    const cashFlowApi = await request(app).get('/api/v1/accounting/reports/direct_cash_flow?from=2026-05-01&through=2026-05-31').set(bearer(ctx.ownerToken)).expect(200);
    expect(cashFlowApi.body.data.totals).toMatchObject(cashFlow.totals);
    const branch = await request(app).get('/api/v1/accounting/reports/branch_profitability?from=2026-05-01&through=2026-05-31').set(bearer(ctx.ownerToken)).expect(200);
    expect(branch.body.data.rows).toEqual([expect.objectContaining({ branch_id: ctx.branchId, net_earned_revenue_minor: '1250', expenses_minor: '0', net_profit_minor: '1250', net_margin_basis_points: '10000' })]);
    const csv = await request(app).get('/api/v1/accounting/reports/income_statement?from=2026-05-01&through=2026-05-31&format=csv')
      .set(bearer(ctx.ownerToken)).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv'); expect(csv.text).toContain('1250'); expect(csv.text).toContain('Total'); expect(csv.text).toContain('Net earned revenue in minor units');
    await request(app).get('/api/v1/accounting/reports/trial_balance?through=2026-05-31').set(bearer(ctx.accountant.token)).expect(200);
    await request(app).get('/api/v1/accounting/reports/trial_balance?through=2026-05-31&format=csv').set(bearer(ctx.accountant.token)).expect(403);
  });

  it('does not resolve a foreign or nonexistent branch filter in an accounting report', async () => {
    const foreignOrganization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Foreign reporting clinic', email: `foreign-${randomUUID()}@example.test`, phone: '+966500000009' } });
    const foreignBranch = await prisma.branch.create({ data: { organization_id: foreignOrganization.id, name: 'Foreign branch', code: 'FOREIGN', is_main: true } });
    await request(app).get(`/api/v1/accounting/reports/trial_balance?through=2026-05-31&branch_id=${foreignBranch.id}`)
      .set(bearer(ctx.ownerToken)).expect(404);
    await request(app).get(`/api/v1/accounting/reports/receivable_aging?through=2026-05-31&branch_id=${foreignBranch.id}`)
      .set(bearer(ctx.ownerToken)).expect(404);
    await request(app).get(`/api/v1/accounting/reports/trial_balance?through=2026-05-31&branch_id=${randomUUID()}`)
      .set(bearer(ctx.ownerToken)).expect(404);
    await request(app).get(`/api/v1/accounting/reports/payable_aging?through=2026-05-31&branch_id=${randomUUID()}`)
      .set(bearer(ctx.ownerToken)).expect(404);
  });

  it('keeps a branch-limited accountant out of another branch report and export', async () => {
    const otherBranch = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Restricted branch', code: 'RESTRICTED' } });
    const read = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'accounting', action: 'read' } } });
    const exportGrant = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'accounting', action: 'export' } } });
    const limitedRole = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Branch finance', slug: `branch-finance-${randomUUID()}`,
      role_permissions: { create: [{ permission_id: read.id, scope: 'all' }, { permission_id: exportGrant.id, scope: 'all' }] } } });
    const limitedUser = await prisma.user.create({ data: { organization_id: ctx.organizationId, branch_id: ctx.branchId,
      email: `branch-finance-${randomUUID()}@example.test`, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: 'Branch', last_name: 'Finance',
      user_roles: { create: [{ role_id: limitedRole.id }] } } });
    const accountant = { token: await loginAs(app, limitedUser.email) };
    await request(app).get(`/api/v1/accounting/reports/trial_balance?through=2026-05-31&branch_id=${otherBranch.id}`)
      .set(bearer(accountant.token)).expect(404);
    await request(app).get(`/api/v1/accounting/reports/trial_balance?through=2026-05-31&branch_id=${otherBranch.id}&format=csv`)
      .set(bearer(accountant.token)).expect(404);
    await request(app).get('/api/v1/accounting/reports/trial_balance?through=2026-05-31')
      .set(bearer(accountant.token)).expect(200);
  });

  it('reconciles patient and insurer aging to posted receivable journals at the requested as-of date', async () => {
    await prisma.accountingPeriod.upsert({ where: { organization_id_book_id_start_day: { organization_id: ctx.organizationId, book_id: bookId,
      start_day: new Date('2026-03-01') } }, create: { organization_id: ctx.organizationId, book_id: bookId, start_day: new Date('2026-03-01') }, update: {} });
    const [patientAr, insurerAr, cash, revenue] = await Promise.all([
      prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: bookId, code: 'AGE-PAT', name_en: 'Aging patient receivable', name_ar: 'ذمم مرضى', type: 'asset', statement_key: 'receivable', source_mapping: 'patient_receivable' } }),
      prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: bookId, code: 'AGE-INS', name_en: 'Aging insurer receivable', name_ar: 'ذمم تأمين', type: 'asset', statement_key: 'receivable', source_mapping: 'insurer_receivable' } }),
      prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: bookId, code: 'AGE-CASH', name_en: 'Aging cash', name_ar: 'نقد الأعمار', type: 'asset', statement_key: 'cash', source_mapping: 'cash_drawer' } }),
      prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: bookId, code: 'AGE-REV', name_en: 'Aging revenue', name_ar: 'إيراد الأعمار', type: 'revenue', statement_key: 'service_revenue' } }),
    ]);
    const invoice = await prisma.invoice.create({ data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: ctx.patientId,
      created_by: ctx.userId, invoice_number: 'AGE-0001', invoice_date: new Date('2026-01-01T00:00:00Z'), due_date: new Date('2026-01-31T00:00:00Z'),
      status: 'issued', subtotal: '30', patient_total: '10', insurer_total: '20', patient_balance: '7.5', insurer_balance: '20', total: '30' } });
    const post = async (sourceKind: string, sourceId: string, eventKind: string, date: string, payload: Prisma.InputJsonValue, lines: Array<{accountId:string; debitMinor:bigint; creditMinor:bigint}>) => {
      const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      await runAsOrganization(ctx.organizationId, () => appDb.$transaction(async (tx) => {
        const event = await captureAccountingSource(tx, { organization_id: ctx.organizationId, book_id: bookId, source_kind: sourceKind, source_id: sourceId,
          event_kind: eventKind, source_version: 1, predecessor_id: null, effective_day: new Date(`${date}T00:00:00Z`), payload, payload_hash: payloadHash });
        await postAccountingSource(tx, { organizationId: ctx.organizationId, bookId, eventId: event.id, payloadHash, postingMonth: `${date.slice(0,7)}-01`, actorId: ctx.userId,
          lines: lines.map((line)=>({ ...line, branchId: ctx.branchId })) });
      }));
    };
    await post('invoice', invoice.id, 'issued', '2026-01-01', { branch_id: ctx.branchId, invoice_id: invoice.id }, [
      { accountId: patientAr.id, debitMinor: 1000n, creditMinor: 0n }, { accountId: insurerAr.id, debitMinor: 2000n, creditMinor: 0n },
      { accountId: revenue.id, debitMinor: 0n, creditMinor: 3000n },
    ]);
    await post('patient_payment', randomUUID(), 'receipt', '2026-03-15', { branch_id: ctx.branchId, invoice_id: invoice.id, payment_kind: 'payment' }, [
      { accountId: cash.id, debitMinor: 250n, creditMinor: 0n }, { accountId: patientAr.id, debitMinor: 0n, creditMinor: 250n },
    ]);
    const prior = await request(app).get('/api/v1/accounting/reports/receivable_aging?through=2026-02-01').set(bearer(ctx.ownerToken)).expect(200);
    expect(prior.body.data.totals).toMatchObject({ days_1_30_minor: '3000', credit_balance_minor: '0' });
    const current = await request(app).get('/api/v1/accounting/reports/receivable_aging?through=2026-03-31').set(bearer(ctx.ownerToken)).expect(200);
    expect(current.body.data).toMatchObject({ as_of: '2026-03-31', totals: { current_minor: '0', days_1_30_minor: '0', days_31_60_minor: '2750', credit_balance_minor: '0' } });
    expect(current.body.data.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ payer: 'patient', invoice_number: 'AGE-0001', balance_minor: '750', days_31_60_minor: '750' }),
      expect.objectContaining({ payer: 'insurer', invoice_number: 'AGE-0001', balance_minor: '2000', days_31_60_minor: '2000' }),
    ]));
    const csv = await request(app).get('/api/v1/accounting/reports/receivable_aging?through=2026-03-31&format=csv').set(bearer(ctx.ownerToken)).expect(200);
    expect(csv.text).toContain('AGE-0001'); expect(csv.text).toContain('1–30 days (minor units)');
    expect(csv.text).toContain('Total'); expect(csv.text).toContain('2750');
  });

  it('reconciles supplier payable aging and CSV totals to posted payable journals as of the selected date', async () => {
    await prisma.accountingPeriod.upsert({ where: { organization_id_book_id_start_day: { organization_id: ctx.organizationId, book_id: bookId,
      start_day: new Date('2026-07-01') } }, create: { organization_id: ctx.organizationId, book_id: bookId, start_day: new Date('2026-07-01') }, update: {} });
    const [payable, cash] = await Promise.all([
      prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: bookId, code: 'AGE-PAY', name_en: 'Aging supplier payable', name_ar: 'ذمم مورد', type: 'liability', statement_key: 'payable', source_mapping: 'supplier_payable' } }),
      prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: bookId, code: 'AGE-PAY-CASH', name_en: 'Aging supplier cash', name_ar: 'نقد المورد', type: 'asset', statement_key: 'cash' } }),
    ]);
    const supplier = await prisma.accountingSupplier.create({ data: { organization_id: ctx.organizationId, book_id: bookId, code: `AGE-${randomUUID().slice(0,8)}`, name: 'Aging fixture supplier' } });
    const receipt = await prisma.accountingStockReceipt.create({ data: { organization_id: ctx.organizationId, book_id: bookId, supplier_id: supplier.id,
      branch_id: ctx.branchId, receipt_number: `AGE-R-${randomUUID()}`, received_on: new Date('2026-07-01'), actor_id: ctx.userId,
      idempotency_key: randomUUID(), request_hash: 'a'.repeat(64) } });
    const bill = await prisma.accountingSupplierBill.create({ data: { organization_id: ctx.organizationId, book_id: bookId, supplier_id: supplier.id, receipt_id: receipt.id,
      branch_id: ctx.branchId, supplier_number: `AGE-B-${randomUUID()}`, invoice_day: new Date('2026-07-01'), due_day: new Date('2026-07-10'),
      net_minor: 1000n, tax_minor: 0n, total_minor: 1000n, actor_id: ctx.userId, idempotency_key: randomUUID(), request_hash: 'b'.repeat(64) } });
    const post = async (sourceKind: string, sourceId: string, date: string, payload: Prisma.InputJsonValue,
      lines: Array<{ accountId: string; debitMinor: bigint; creditMinor: bigint }>) => {
      const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      await runAsOrganization(ctx.organizationId, () => appDb.$transaction(async (tx) => {
        const event = await captureAccountingSource(tx, { organization_id: ctx.organizationId, book_id: bookId, source_kind: sourceKind, source_id: sourceId,
          event_kind: 'settlement', source_version: 1, predecessor_id: null, effective_day: new Date(`${date}T00:00:00Z`), payload, payload_hash: payloadHash });
        await postAccountingSource(tx, { organizationId: ctx.organizationId, bookId, eventId: event.id, payloadHash, postingMonth: '2026-07-01', actorId: ctx.userId,
          lines: lines.map((line) => ({ ...line, branchId: ctx.branchId })) });
      }));
    };
    await post('supplier_bill', bill.id, '2026-07-01', { branch_id: ctx.branchId, bill_id: bill.id }, [
      { accountId: cash.id, debitMinor: 1000n, creditMinor: 0n }, { accountId: payable.id, debitMinor: 0n, creditMinor: 1000n },
    ]);
    const prior = await request(app).get('/api/v1/accounting/reports/payable_aging?through=2026-07-09').set(bearer(ctx.ownerToken)).expect(200);
    expect(prior.body.data.totals).toMatchObject({ current_minor: '1000', balance_minor: '1000' });
    await post('supplier_payment', randomUUID(), '2026-07-20', { branch_id: ctx.branchId, bill_id: bill.id }, [
      { accountId: payable.id, debitMinor: 250n, creditMinor: 0n }, { accountId: cash.id, debitMinor: 0n, creditMinor: 250n },
    ]);
    const current = await request(app).get('/api/v1/accounting/reports/payable_aging?through=2026-07-31').set(bearer(ctx.ownerToken)).expect(200);
    expect(current.body.data.rows).toEqual(expect.arrayContaining([expect.objectContaining({ supplier_number: bill.supplier_number,
      supplier: supplier.name, balance_minor: '750', days_1_30_minor: '750', days_31_60_minor: '0' })]));
    expect(current.body.data.totals).toMatchObject({ balance_minor: '750', days_1_30_minor: '750' });
    const csv = await request(app).get('/api/v1/accounting/reports/payable_aging?through=2026-07-31&format=csv').set(bearer(ctx.ownerToken)).expect(200);
    expect(csv.text).toContain(bill.supplier_number); expect(csv.text).toContain('Total'); expect(csv.text).toContain('750');
  });

  it('rehearses January and February independently to every expected financial total', async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    const book = await prisma.accountingBook.create({ data: { organization_id: ctx.organizationId, currency: organization.currency, minor_digits: 2,
      timezone: organization.timezone, fiscal_start_month: 1, cutover_day: new Date('2026-01-01'), stock_method: 'fifo', activated_at: new Date() } });
    bookId = book.id;
    await prisma.accountingPeriod.createMany({ data: [
      { organization_id: ctx.organizationId, book_id: bookId, start_day: new Date('2026-01-01') },
      { organization_id: ctx.organizationId, book_id: bookId, start_day: new Date('2026-02-01') },
    ] });
    const chart = [
      ['BANK', 'Bank', 'asset', 'cash', 'bank'], ['DRAWER', 'Cashier drawer', 'asset', 'cash', 'cash_drawer'], ['VAULT', 'Cash vault', 'asset', 'cash', null],
      ['CARD', 'Card clearing', 'asset', 'clearing', 'processor_clearing'], ['ADVANCE', 'Patient advances', 'liability', 'liability', 'patient_advance'],
      ['REFUND', 'Refund payable', 'liability', 'liability', 'credit_payable'], ['INS-AR', 'Insurer receivable', 'asset', 'receivable', 'insurer_receivable'],
      ['STOCK', 'Clinic inventory', 'asset', 'inventory', 'inventory'], ['GRNI', 'Goods receipt accrual', 'liability', 'liability', 'goods_received'],
      ['PAYABLE', 'Supplier payable', 'liability', 'liability', 'supplier_payable'], ['PAYROLL-PAY', 'Payroll payable', 'liability', 'liability', 'payroll_payable'],
      ['PREPAID', 'Prepaid rent', 'asset', 'prepaid', 'prepaid_expense'], ['EQUIPMENT', 'Equipment', 'asset', 'fixed_assets', null],
      ['ACC-DEP', 'Accumulated depreciation', 'asset', 'fixed_assets', 'accumulated_depreciation'], ['CAPITAL', 'Owner capital', 'equity', 'equity', 'owner_equity'],
      ['REVENUE', 'Service revenue', 'revenue', 'revenue', 'service_revenue'], ['EXPENSE', 'Operating costs', 'expense', 'expense', 'operating_expense'],
    ] as const;
    const accountIds: Record<string, string> = {};
    for (const [code, name, type, statementKey, mapping] of chart) {
      const row = await prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: bookId, code,
        name_en: name, name_ar: name, type, statement_key: statementKey, source_mapping: mapping } });
      accountIds[code] = row.id;
    }
    const post = async (day: string, lines: Array<{ account: string; debit: bigint; credit: bigint }>) => {
      const sourceId = randomUUID(); const payload = { branch_id: ctx.branchId, amount_minor: lines.reduce((sum, line) => sum + line.debit, 0n).toString() };
      const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      await runAsOrganization(ctx.organizationId, () => appDb.$transaction(async (tx) => {
        const event = await captureAccountingSource(tx, { organization_id: ctx.organizationId, book_id: bookId, source_kind: 'rehearsal', source_id: sourceId,
          event_kind: 'posted', source_version: 1, predecessor_id: null, effective_day: new Date(`${day}T12:00:00Z`), payload, payload_hash: payloadHash });
        await postAccountingSource(tx, { organizationId: ctx.organizationId, bookId, eventId: event.id, payloadHash,
          postingMonth: `${day.slice(0, 7)}-01`, actorId: ctx.userId,
          lines: lines.map((line) => ({ accountId: accountIds[line.account], branchId: ctx.branchId, debitMinor: line.debit, creditMinor: line.credit })) });
      }));
    };
    const j = (debit: string, credit: string, amount: bigint) => [
      { account: debit, debit: amount, credit: 0n }, { account: credit, debit: 0n, credit: amount },
    ];
    // January operating sequence: owner funding, advance/deferred package delivery and credit, insured service,
    // inventory consumption, payroll, prepaid rent, asset purchase, depreciation, operating cost and custody payout.
    await post('2026-01-02', j('BANK', 'CAPITAL', 2000n));
    await post('2026-01-03', j('DRAWER', 'ADVANCE', 900n));
    await post('2026-01-10', j('ADVANCE', 'REVENUE', 540n));
    await post('2026-01-11', j('REVENUE', 'REFUND', 40n));
    await post('2026-01-11', j('ADVANCE', 'REFUND', 60n));
    await post('2026-01-15', [ { account: 'CARD', debit: 100n, credit: 0n }, { account: 'INS-AR', debit: 200n, credit: 0n },
      { account: 'REVENUE', debit: 0n, credit: 300n } ]);
    await post('2026-01-18', j('BANK', 'INS-AR', 150n));
    await post('2026-01-19', j('STOCK', 'GRNI', 100n));
    await post('2026-01-22', j('EXPENSE', 'STOCK', 40n));
    await post('2026-01-24', j('EXPENSE', 'PAYROLL-PAY', 100n));
    // The 50 commission is accrued as earned; the later imported confirmation is a zero-value confirmation.
    await post('2026-01-24', j('EXPENSE', 'PAYROLL-PAY', 50n));
    await post('2026-01-25', j('PREPAID', 'BANK', 300n));
    await post('2026-01-26', j('EQUIPMENT', 'BANK', 600n));
    await post('2026-01-28', j('EXPENSE', 'PREPAID', 100n));
    await post('2026-01-29', j('EXPENSE', 'ACC-DEP', 50n));
    await post('2026-01-30', j('EXPENSE', 'DRAWER', 30n));
    await post('2026-01-31', [ { account: 'VAULT', debit: 500n, credit: 0n }, { account: 'DRAWER', debit: 0n, credit: 500n } ]);
    const publishJan = await runAsOrganization(ctx.organizationId, () => appDb.$transaction((tx) => publishAccountingPeriod(tx, {
      organizationId: ctx.organizationId, bookId, start: '2026-01-01', actorId: ctx.userId,
    })));
    expect(publishJan).toMatchObject({ status: 'published', revision: 1, journal_count: 17 });

    const read = (kind: string, from: string, through: string) => runAsOrganization(ctx.organizationId, () => appDb.$transaction((tx) =>
      financialStatement(tx, { organizationId: ctx.organizationId, bookId, kind, from, through, branchIds: undefined, language: 'en' })));
    const janIncome = await read('income_statement', '2026-01-01', '2026-01-31');
    const janCashFlow = await read('direct_cash_flow', '2026-01-01', '2026-01-31');
    const janBalance = await read('balance_sheet', '2026-01-01', '2026-01-31');
    const janTrial = await read('trial_balance', '2026-01-01', '2026-01-31');
    expect(janIncome.totals).toMatchObject({ net_earned_revenue_minor: '800', expenses_minor: '370', net_profit_minor: '430' });
    expect(janCashFlow.totals).toMatchObject({ operating_minor: '720', investing_minor: '-600', financing_minor: '2000' });
    expect(janBalance.totals).toMatchObject({ assets_minor: '3080', liabilities_minor: '650', equity_minor: '2430' });
    const janTrialTotals = janTrial.totals as Record<string, string>;
    expect(janTrialTotals).toMatchObject({ debit_minor: janTrialTotals.credit_minor });
    const janRows = janTrial.rows as Array<{ code: string; balance_minor: string }>;
    const janBalances = new Map<string, string>(janRows.map((row) => [row.code, row.balance_minor]));
    expect(Object.fromEntries(janBalances)).toMatchObject({ BANK: '1250', DRAWER: '370', VAULT: '500', CARD: '100', 'INS-AR': '50', STOCK: '60', PREPAID: '200', EQUIPMENT: '600',
      'ACC-DEP': '-50', ADVANCE: '300', REFUND: '100', GRNI: '100', 'PAYROLL-PAY': '150', CAPITAL: '2000', REVENUE: '800', EXPENSE: '370' });
    const janBalanceTotals = janBalance.totals as Record<string, string>;
    expect(janBalanceTotals.equity_minor).toBe((BigInt(janBalanceTotals.assets_minor) - BigInt(janBalanceTotals.liabilities_minor)).toString());
    expect(BigInt(janBalances.get('BANK')!) + BigInt(janBalances.get('DRAWER')!) + BigInt(janBalances.get('VAULT')!)).toBe(2120n);

    // February settlement/refund and remaining delivery, contracted payer concession, price variance, expenses and scheduled release.
    await post('2026-02-02', j('ADVANCE', 'REVENUE', 300n));
    await post('2026-02-04', j('INS-AR', 'BANK', 150n));
    await post('2026-02-05', j('REVENUE', 'INS-AR', 50n));
    await post('2026-02-06', j('BANK', 'INS-AR', 150n));
    await post('2026-02-08', [ { account: 'BANK', debit: 97n, credit: 0n }, { account: 'EXPENSE', debit: 3n, credit: 0n },
      { account: 'CARD', debit: 0n, credit: 100n } ]);
    await post('2026-02-09', j('REFUND', 'DRAWER', 100n));
    await post('2026-02-11', [ { account: 'GRNI', debit: 100n, credit: 0n }, { account: 'STOCK', debit: 12n, credit: 0n },
      { account: 'EXPENSE', debit: 8n, credit: 0n }, { account: 'PAYABLE', debit: 0n, credit: 120n } ]);
    await post('2026-02-12', j('PAYABLE', 'BANK', 120n));
    await post('2026-02-15', j('PAYROLL-PAY', 'BANK', 150n));
    await post('2026-02-18', j('EXPENSE', 'PAYROLL-PAY', 30n));
    await post('2026-02-20', j('EXPENSE', 'PREPAID', 100n));
    await post('2026-02-22', j('EXPENSE', 'ACC-DEP', 50n));
    await post('2026-02-24', j('EXPENSE', 'STOCK', 24n));
    const febIncome = await read('income_statement', '2026-02-01', '2026-02-28');
    const febCashFlow = await read('direct_cash_flow', '2026-02-01', '2026-02-28');
    const febBalance = await read('balance_sheet', '2026-02-01', '2026-02-28');
    const febTrial = await read('trial_balance', '2026-01-01', '2026-02-28');
    expect(febIncome.totals).toMatchObject({ net_earned_revenue_minor: '250', expenses_minor: '215', net_profit_minor: '35', net_margin_basis_points: '1400' });
    expect(febCashFlow.totals).toMatchObject({ operating_minor: '-273', investing_minor: '0', financing_minor: '0' });
    expect(febBalance.totals).toMatchObject({ assets_minor: '2495', liabilities_minor: '30', equity_minor: '2465' });
    const febBalanceTotals = febBalance.totals as Record<string, string>;
    expect(febBalanceTotals.equity_minor).toBe((BigInt(febBalanceTotals.assets_minor) - BigInt(febBalanceTotals.liabilities_minor)).toString());
    const febTrialTotals = febTrial.totals as Record<string, string>;
    expect(febTrialTotals).toMatchObject({ debit_minor: febTrialTotals.credit_minor });
    const febRows = febTrial.rows as Array<{ code: string; balance_minor: string }>;
    const febBalances = new Map<string, string>(febRows.map((row) => [row.code, row.balance_minor]));
    expect(Object.fromEntries(febBalances)).toMatchObject({ BANK: '1077', DRAWER: '270', VAULT: '500', CARD: '0', 'INS-AR': '0', STOCK: '48', PREPAID: '100', EQUIPMENT: '600',
      'ACC-DEP': '-100', ADVANCE: '0', REFUND: '0', GRNI: '0', PAYABLE: '0', 'PAYROLL-PAY': '30', CAPITAL: '2000', REVENUE: '1050', EXPENSE: '585' });
    expect(BigInt(febBalances.get('BANK')!) + BigInt(febBalances.get('DRAWER')!) + BigInt(febBalances.get('VAULT')!)).toBe(1847n);
  });
});
