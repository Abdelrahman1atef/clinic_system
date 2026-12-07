import request from 'supertest';
import { createHash, randomUUID } from 'node:crypto';
import app from '../../src/app';
import { processAccountingBatch } from '../../src/modules/accounting/accounting.processor';
import { bust } from '../../src/modules/entitlement/entitlement.service';
import { bearer } from '../setup/auth';
import { disconnectDb, prisma, resetDb } from '../setup/db';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';

describe('accounting payroll imports', () => {
  let ctx: CycleContext;
  let bookId: string;
  let expenseId: string;
  let payableId: string;
  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    const book = await prisma.accountingBook.create({ data: { organization_id: ctx.organizationId, currency: organization.currency,
      minor_digits: 2, timezone: organization.timezone, fiscal_start_month: 1, cutover_day: new Date('2026-01-01Z'),
      stock_method: 'fifo', activated_at: new Date() } });
    bookId = book.id;
    await prisma.accountingPeriod.create({ data: { organization_id: ctx.organizationId, book_id: book.id,
      start_day: new Date('2026-02-01Z'), status: 'open' } });
    await prisma.tenantFeatureOverride.create({ data: { organization_id: ctx.organizationId, key: 'core.accounting', enabled: true,
      reason: 'Payroll integration test', ends_at: new Date(Date.now() + 86_400_000), set_by: ctx.userId } });
    const payrollPrepare = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'accounting_payroll', action: 'prepare' } } });
    await prisma.rolePermission.upsert({ where: { role_id_permission_id: { role_id: ctx.roles.owner, permission_id: payrollPrepare.id } },
      update: { scope: 'all' }, create: { organization_id: ctx.organizationId, role_id: ctx.roles.owner, permission_id: payrollPrepare.id, scope: 'all' } });
    await bust(ctx.organizationId);
    expenseId = (await prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: book.id,
      code: 'PAYROLL_EXP', name_en: 'Payroll expense', name_ar: 'مصروف الرواتب', type: 'expense', statement_key: 'payroll',
      source_mapping: 'payroll_expense' } })).id;
    payableId = (await prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: book.id,
      code: 'PAYROLL_AP', name_en: 'Payroll payable', name_ar: 'رواتب مستحقة', type: 'liability', statement_key: 'payroll',
      source_mapping: 'payroll_payable' } })).id;
  });
  afterAll(disconnectDb);

  it('previews effective fixed compensation, applies a payroll import and posts a balanced accrual once', async () => {
    await request(app).post('/api/v1/accounting/payroll/compensation').set(bearer(ctx.ownerToken)).send({ provider_id: ctx.doctor.id,
      effective_from: '2026-02-01', component: 'fixed', fixed_minor: '5000', reason: 'Signed monthly fixed compensation' }).expect(200);
    const row = { provider_id: ctx.doctor.id, branch_id: ctx.branchId, component_key: 'doctor-fixed-feb-2026', amount_minor: '5000' };
    const conflictingRow = { ...row, component_key: 'doctor-fixed-conflict-feb-2026', amount_minor: '5001' };
    const preview = await request(app).post('/api/v1/accounting/payroll/imports/preview').set(bearer(ctx.ownerToken))
      .send({ period_start: '2026-02-01', rows: [row] }).expect(200);
    expect(preview.body.data.rows).toEqual([expect.objectContaining({ imported_minor: '5000', expected_minor: '5000', outcome: 'create_accrual' })]);
    const key = `payroll-${randomUUID()}`;
    const applied = await request(app).post('/api/v1/accounting/payroll/imports').set(bearer(ctx.ownerToken)).set('Idempotency-Key', key)
      .send({ period_start: '2026-02-01', rows: [row, conflictingRow] }).expect(200);
    expect(applied.body.data.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ amount_minor: '5000', outcome: 'create_accrual' }),
      expect.objectContaining({ amount_minor: '5001', outcome: 'review_conflict', event_id: null }),
    ]));
    await processAccountingBatch({ now: new Date(Date.now() + 120_000), batchSize: 20 });
    const eventId = applied.body.data.rows.find((item: { event_id: string | null }) => item.event_id)?.event_id as string;
    expect(await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: eventId } })).toMatchObject({ status: 'posted', source_kind: 'payroll' });
    const journal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId, event_id: eventId } });
    const lines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId, journal_id: journal.id } });
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: expenseId, debit_minor: 5000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: payableId, debit_minor: 0n, credit_minor: 5000n }),
    ]));
    expect(lines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(5000n);
    expect(lines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(5000n);
    const replay = await request(app).post('/api/v1/accounting/payroll/imports').set(bearer(ctx.ownerToken)).set('Idempotency-Key', key)
      .send({ period_start: '2026-02-01', rows: [row, conflictingRow] }).expect(200);
    expect(replay.body.data).toMatchObject({ id: applied.body.data.id, replayed: true });
    const mismatch = await request(app).post('/api/v1/accounting/payroll/imports/preview').set(bearer(ctx.ownerToken))
      .send({ period_start: '2026-02-01', rows: [conflictingRow] }).expect(200);
    expect(mismatch.body.data.rows[0]).toMatchObject({ expected_minor: '5000', outcome: 'review_conflict' });
  });

  it('calculates percentage compensation from posted net service earnings and excludes tax and advances', async () => {
    await request(app).post('/api/v1/accounting/payroll/compensation').set(bearer(ctx.ownerToken)).send({ provider_id: ctx.doctor.id,
      effective_from: '2026-03-01', component: 'percentage', rate_basis_points: 1000, basis: 'net_earned', reason: 'Signed commission on earned net services' }).expect(200);
    const payload = { provider_id: ctx.doctor.id, branch_id: ctx.branchId, delta_minor: '12000', tax_minor: '2400', payment_method: 'cash' };
    await prisma.accountingSourceEvent.create({ data: { organization_id: ctx.organizationId, book_id: bookId, source_kind: 'procedure',
      source_id: randomUUID(), event_kind: 'delivery', source_version: 1, effective_day: new Date('2026-03-15Z'), payload,
      payload_hash: createHash('sha256').update(JSON.stringify(payload)).digest('hex'), status: 'posted', processed_at: new Date() } });
    const preview = await request(app).post('/api/v1/accounting/payroll/imports/preview').set(bearer(ctx.ownerToken))
      .send({ period_start: '2026-03-01', rows: [{ provider_id: ctx.doctor.id, branch_id: ctx.branchId,
        component_key: 'doctor-commission-mar-2026', amount_minor: '1200' }] }).expect(200);
    expect(preview.body.data.rows[0]).toMatchObject({ expected_minor: '1200', outcome: 'create_accrual' });
  });

  it('calculates allocated collections on net invoice service value rather than tax or unapplied advance cash', async () => {
    await request(app).post('/api/v1/accounting/payroll/compensation').set(bearer(ctx.ownerToken)).send({ provider_id: ctx.doctor.id,
      effective_from: '2026-04-01', component: 'percentage', rate_basis_points: 1000, basis: 'allocated_collections',
      reason: 'Signed commission on allocated net collections' }).expect(200);
    const plan = await prisma.treatmentPlan.create({ data: { organization_id: ctx.organizationId, branch_id: ctx.branchId,
      patient_id: ctx.patientId, provider_id: ctx.doctor.id, plan_number: 'TP-PAYROLL-01', title: 'Commission attribution' } });
    const phase = await prisma.treatmentPhase.create({ data: { organization_id: ctx.organizationId, treatment_plan_id: plan.id,
      phase_number: 1, name: 'Procedure', sort_order: 1 } });
    const planned = await prisma.plannedProcedure.create({ data: { organization_id: ctx.organizationId, treatment_phase_id: phase.id,
      provider_id: ctx.doctor.id, name: 'Commission service', estimated_price: 100, final_price: 100, sort_order: 1 } });
    const invoice = await prisma.invoice.create({ data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: ctx.patientId,
      invoice_number: 'INV-PAYROLL-01', invoice_date: new Date('2026-04-01Z'), issued_at: new Date('2026-04-01Z'),
      created_by: ctx.userId, issued_by: ctx.userId, status: 'issued', file_type: 'cash', bill_as: 'cash', subtotal: 100, total: 120,
      patient_total: 120, insurer_total: 0, tax_amount: 20 } });
    await prisma.invoiceItem.create({ data: { organization_id: ctx.organizationId, invoice_id: invoice.id, planned_procedure_id: planned.id,
      description: 'Commission service', unit_price: 100, total: 100, patient_share: 120, patient_tax: 20 } });
    const payload = { branch_id: ctx.branchId, invoice_id: invoice.id, patient_id: ctx.patientId, payment_kind: 'payment',
      payment_method: 'cash', amount_minor: '6000', currency: 'SAR' };
    await prisma.accountingSourceEvent.create({ data: { organization_id: ctx.organizationId, book_id: bookId, source_kind: 'patient_payment',
      source_id: randomUUID(), event_kind: 'receipt', source_version: 1, effective_day: new Date('2026-04-10Z'), payload,
      payload_hash: createHash('sha256').update(JSON.stringify(payload)).digest('hex'), status: 'posted', processed_at: new Date() } });
    const preview = await request(app).post('/api/v1/accounting/payroll/imports/preview').set(bearer(ctx.ownerToken))
      .send({ period_start: '2026-04-01', rows: [{ provider_id: ctx.doctor.id, branch_id: ctx.branchId,
        component_key: 'doctor-commission-apr-2026', amount_minor: '500' }] }).expect(200);
    expect(preview.body.data.rows[0]).toMatchObject({ expected_minor: '500', outcome: 'create_accrual' });
  });
});
