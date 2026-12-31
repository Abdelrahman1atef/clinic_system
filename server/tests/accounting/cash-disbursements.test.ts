import request from 'supertest';
import app from '../../src/app';
import { processAccountingBatch } from '../../src/modules/accounting/accounting.processor';
import { bust } from '../../src/modules/entitlement/entitlement.service';
import { bearer, createUserWithRoles } from '../setup/auth';
import { disconnectDb, prisma, resetDb } from '../setup/db';
import { clinicMonthStart } from '../setup/accounting-clock';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

describe('cash drawer disbursements', () => {
  let ctx: CycleContext;
  let invoiceId: string;
  let cashAccountId: string;
  let expenseAccountId: string;
  /** The clinic's own month (#1213): the period the cash posted today belongs to, not the UTC month a fixture would guess. */
  let periodStart: Date;
  const post = (token: string, url: string, body: Record<string, unknown>) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const cashier = (token: string, id: string) => post(token, 'cash-counts', {
    cashier_id: id, branch_id: ctx.branchId, counted_amount: '0.00', handed_over_amount: '0.00',
  });
  const receiveCash = (token: string) => post(token, `invoices/${invoiceId}/payments`, { amount: '100.00', payment_method: 'cash' });
  const prepare = (token: string, id: string, amountMinor: string, key: string) =>
    post(token, 'cash-disbursements', { branch_id: ctx.branchId, cashier_id: id, account_id: expenseAccountId,
      amount_minor: amountMinor, reason: 'Approved small clinic operating purchase' }).set('Idempotency-Key', key);
  const approve = (token: string, id: string) => request(app).post(`/api/v1/cash-disbursements/${id}/approve`).set(bearer(token));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-CASH-DISB',
      first_name: 'Drawer', last_name: 'Patient', phone: '+966500007011' } });
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Cash drawer test' });
    await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Consultation', unit_price: '10000.00' });
    const completed = await post(ctx.doctor.token, `encounters/${visit.id}/complete`, {});
    invoiceId = completed.body.data.invoice_id as string;
    await post(ctx.accountant.token, `invoices/${invoiceId}/issue`, {});

    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    const book = await prisma.accountingBook.create({ data: { organization_id: ctx.organizationId, currency: organization.currency,
      minor_digits: 2, timezone: organization.timezone, fiscal_start_month: 1, cutover_day: new Date('2026-12-01T00:00:00Z'),
      stock_method: 'fifo', activated_at: new Date() } });
    periodStart = await clinicMonthStart(ctx.organizationId);
    await prisma.accountingPeriod.create({ data: { organization_id: ctx.organizationId, book_id: book.id,
      start_day: periodStart, status: 'open' } });
    cashAccountId = (await prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: book.id,
      code: 'DRAWER', name_en: 'Cash drawer', name_ar: 'الصندوق', type: 'asset', source_mapping: 'cash_drawer', statement_key: 'cash' } })).id;
    expenseAccountId = (await prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: book.id,
      code: 'OPERATING', name_en: 'Operating expense', name_ar: 'مصروفات تشغيلية', type: 'expense',
      source_mapping: 'operating_expense', statement_key: 'operating_expenses' } })).id;
    await prisma.tenantFeatureOverride.create({ data: { organization_id: ctx.organizationId, key: 'core.accounting', enabled: true,
      reason: 'Cash disbursement integration', ends_at: new Date(Date.now() + 86_400_000), set_by: ctx.userId } });
    await bust(ctx.organizationId);

    for (const action of ['prepare', 'approve', 'disburse'] as const) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'accounting', action } } });
      await prisma.rolePermission.create({ data: { organization_id: ctx.organizationId, role_id: ctx.roles.accountant,
        permission_id: permission.id, scope: 'all' } });
    }
  });
  afterAll(disconnectDb);

  it('requires a separate approver, atomically records custody and posts the balanced expense journal once', async () => {
    const cashierUser = await createUserWithRoles(app, ctx, ['receptionist'], 'disbursement-one@test.clinic');
    expect((await cashier(ctx.accountant.token, cashierUser.userId)).status).toBe(201);
    expect((await receiveCash(cashierUser.token)).status).toBe(201);
    const key = 'drawer-disbursement-001';
    const draft = await prepare(ctx.ownerToken, cashierUser.userId, '1500', key);
    expect(draft.status).toBe(201);
    expect(draft.body.data).toMatchObject({ amount_minor: '1500', status: 'draft', accounting_event_id: null, replayed: false });
    expect((await prepare(ctx.ownerToken, cashierUser.userId, '1500', key)).body.data).toMatchObject({ id: draft.body.data.id, replayed: true });
    expect((await approve(ctx.ownerToken, draft.body.data.id)).status).toBe(409);

    const approved = await approve(ctx.accountant.token, draft.body.data.id);
    expect(approved.status).toBe(200);
    expect(approved.body.data).toMatchObject({ status: 'approved', approved_by: ctx.accountant.id, replayed: false });
    const movement = await prisma.cashCustodyMovement.findFirstOrThrow({ where: { cash_disbursement_id: draft.body.data.id } });
    expect(movement.kind).toBe('disbursement');
    expect(movement.amount.toString()).toBe('15');

    await processAccountingBatch({ batchSize: 50 });
    const event = await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: approved.body.data.accounting_event_id } });
    expect(event.status).toBe('posted');
    const journal = await prisma.accountingJournal.findFirstOrThrow({ where: { event_id: event.id } });
    expect(journal.approval_id).toBe(ctx.accountant.id);
    const lines = await prisma.accountingJournalLine.findMany({ where: { journal_id: journal.id } });
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: expenseAccountId, debit_minor: 1500n, credit_minor: 0n }),
      expect.objectContaining({ account_id: cashAccountId, debit_minor: 0n, credit_minor: 1500n }),
    ]));
    expect(lines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(1500n);
    expect(lines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(1500n);
    await approve(ctx.accountant.token, draft.body.data.id);
    await processAccountingBatch({ batchSize: 50 });
    expect(await prisma.accountingJournal.count({ where: { event_id: event.id } })).toBe(1);
    const position = await request(app).get(`/api/v1/billing/cash-position?cashier_id=${cashierUser.userId}&branch_id=${ctx.branchId}`)
      .set(bearer(ctx.accountant.token));
    expect(position.body.data).toMatchObject({ cash_received: '100.00', cash_custody_outflow: '15.00', expected_amount: '85.00' });
  });

  it('serializes competing approvals, rejects overdraw and leaves closed-period drafts unapproved', async () => {
    const cashierUser = await createUserWithRoles(app, ctx, ['receptionist'], 'disbursement-race@test.clinic');
    expect((await cashier(ctx.accountant.token, cashierUser.userId)).status).toBe(201);
    expect((await receiveCash(cashierUser.token)).status).toBe(201);
    const first = await prepare(ctx.ownerToken, cashierUser.userId, '8000', 'drawer-disbursement-race-a');
    const second = await prepare(ctx.ownerToken, cashierUser.userId, '8000', 'drawer-disbursement-race-b');
    const race = await Promise.all([approve(ctx.accountant.token, first.body.data.id), approve(ctx.accountant.token, second.body.data.id)]);
    expect(race.map((result) => result.status).sort()).toEqual([200, 409]);
    const successful = race.find((result) => result.status === 200)!;
    await processAccountingBatch({ batchSize: 50 });
    expect(await prisma.accountingJournal.count({ where: { event_id: successful.body.data.accounting_event_id } })).toBe(1);

    const overdraw = await prepare(ctx.ownerToken, cashierUser.userId, '2100', 'drawer-disbursement-overdraw');
    expect((await approve(ctx.accountant.token, overdraw.body.data.id)).status).toBe(409);
    expect((await prisma.cashDisbursement.findUniqueOrThrow({ where: { id: overdraw.body.data.id } })).status).toBe('draft');

    const closed = await prepare(ctx.ownerToken, cashierUser.userId, '500', 'drawer-disbursement-closed-period');
    await prisma.accountingPeriod.updateMany({ where: { organization_id: ctx.organizationId, start_day: periodStart }, data: { status: 'published' } });
    expect((await approve(ctx.accountant.token, closed.body.data.id)).status).toBe(409);
    expect((await prisma.cashDisbursement.findUniqueOrThrow({ where: { id: closed.body.data.id } })).status).toBe('draft');
    expect(await prisma.cashCustodyMovement.count({ where: { cash_disbursement_id: closed.body.data.id } })).toBe(0);
  });
});
