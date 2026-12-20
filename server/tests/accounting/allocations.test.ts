import request from 'supertest';
import { randomUUID } from 'node:crypto';
import app from '../../src/app';
import appDb from '../../src/config/db';
import { captureIssuedInvoice, captureProcedureDelivery, postIssuedInvoice, postProcedureDelivery } from '../../src/modules/accounting/accounting.service';
import { bust } from '../../src/modules/entitlement/entitlement.service';
import { runAsOrganization } from '../../src/shared/request-context';
import { bearer, createUserWithRoles, provisionRoles } from '../setup/auth';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';

beforeAll(seedReferenceRows);
afterAll(disconnectDb);

it('requires a separate authorized actor to approve a complete fixed-plan allocation', async () => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Allocation approval clinic' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN' } });
  const roles = await provisionRoles(organization.id);
  await prisma.tenantFeatureOverride.create({ data: { organization_id: organization.id, key: 'core.accounting', enabled: true,
    reason: 'Allocation approval test', ends_at: new Date(Date.now() + 86_400_000), set_by: '00000000-0000-4000-8000-000000000001' } });
  await bust(organization.id);
  const owner = await createUserWithRoles(app, { organizationId: organization.id, branchId: branch.id, userId: branch.id,
    roleId: roles.owner, roles }, ['owner']);
  const independentOwner = await createUserWithRoles(app, { organizationId: organization.id, branchId: branch.id, userId: branch.id,
    roleId: roles.owner, roles }, ['owner']);
  const nextApprover = await createUserWithRoles(app, { organizationId: organization.id, branchId: branch.id, userId: branch.id,
    roleId: roles.owner, roles }, ['owner']);
  const book = await prisma.accountingBook.create({ data: { organization_id: organization.id, currency: organization.currency,
    minor_digits: 2, timezone: 'Asia/Riyadh', fiscal_start_month: 1, cutover_day: new Date('2026-12-01'), stock_method: 'fifo',
    activated_at: new Date('2026-12-01') } });
  await prisma.accountingPeriod.create({ data: { organization_id: organization.id, book_id: book.id, start_day: new Date('2026-12-01') } });
  const unbilled = await prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id, code: 'UNBILLED',
    name_en: 'Unbilled services', name_ar: 'خدمات غير مفوترة', type: 'asset', source_mapping: 'unbilled_service', statement_key: 'receivables' } });
  const revenue = await prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id, code: 'REVENUE',
    name_en: 'Service revenue', name_ar: 'إيراد الخدمات', type: 'revenue', source_mapping: 'service_revenue', statement_key: 'revenue' } });
  const patientAr = await prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id, code: 'PATIENT_AR',
    name_en: 'Patient receivable', name_ar: 'ذمم المرضى', type: 'asset', source_mapping: 'patient_receivable', statement_key: 'receivables' } });
  const deferred = await prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id, code: 'DEFERRED',
    name_en: 'Deferred service', name_ar: 'إيراد مؤجل', type: 'liability', source_mapping: 'deferred_service', statement_key: 'deferred' } });
  const patient = await prisma.patient.create({ data: { organization_id: organization.id, branch_id: branch.id,
    patient_number: 'P-ALLOC-01', first_name: 'Allocation', last_name: 'Patient', phone: '+966500123456' } });
  const plan = await prisma.treatmentPlan.create({ data: { organization_id: organization.id, branch_id: branch.id, patient_id: patient.id,
    provider_id: owner.userId, plan_number: 'TP-ALLOC-01', title: 'Fixed plan', pricing_mode: 'fixed_plan' } });
  const phase = await prisma.treatmentPhase.create({ data: { organization_id: organization.id, treatment_plan_id: plan.id,
    phase_number: 1, name: 'Package', sort_order: 1 } });
  const procedures = await Promise.all([
    prisma.plannedProcedure.create({ data: { organization_id: organization.id, treatment_phase_id: phase.id, name: 'Session one',
      estimated_price: 50, final_price: 50, sort_order: 1, status: 'completed' } }),
    prisma.plannedProcedure.create({ data: { organization_id: organization.id, treatment_phase_id: phase.id, name: 'Session two',
      estimated_price: 50, final_price: 50, sort_order: 2 } }),
  ]);
  const agreement = await prisma.planAgreement.create({ data: { organization_id: organization.id, treatment_plan_id: plan.id,
    version: 1, pricing_mode: 'fixed_plan', agreed_total: 90, currency: organization.currency, billing_schedule: 'full',
    vat_snapshot: { vat_rate: '0', vat_exempt_citizens: false }, accepted_by: owner.userId } });
  const performedId = randomUUID();
  const procedureEvidence = { id: performedId, organization_id: organization.id, encounter_id: randomUUID(), patient_id: patient.id,
    provider_id: owner.userId, service_id: null, planned_procedure_id: procedures[0].id, treatment_plan_id: plan.id,
    status: 'completed', performed_at: new Date('2026-12-03T12:00:00Z'), quantity: 1, unit_price: '50.00', discount: '0.00', total_price: '50.00' };
  const heldEvent = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
    captureProcedureDelivery(tx, procedureEvidence, null, branch.id)));
  expect(heldEvent?.status).toBe('pending');

  const prepare = (token: string, progressPercent = 100, allocationMethod: 'relative_standalone' | 'equal' = 'relative_standalone',
    reason = 'Approved package allocation based on relative standalone prices') => request(app)
    .post(`/api/v1/accounting/treatment-plans/${plan.id}/allocations`).set(bearer(token)).send({ reason, progress_percent: progressPercent,
      allocation_method: allocationMethod });
  const prepareResponse = await prepare(owner.token, 60).expect(200);
  expect(prepareResponse.body.data).toMatchObject({ status: 'draft', prepared_by: owner.userId, approved_by: null, allocation_method: 'relative_standalone' });
  expect(prepareResponse.body.data.lines.map((line: { amount_minor: string }) => line.amount_minor)).toEqual(['4500', '4500']);
  const inbox = await request(app).get('/api/v1/accounting/allocations').set(bearer(owner.token)).expect(200);
  expect(inbox.body.data.items).toEqual(expect.arrayContaining([expect.objectContaining({
    id: prepareResponse.body.data.id, status: 'draft', plan: expect.objectContaining({ plan_number: plan.plan_number,
      patient: expect.objectContaining({ patient_number: patient.patient_number }) }),
    lines: expect.arrayContaining([expect.objectContaining({ amount_minor: '4500' })]),
  })]));

  const approve = (token: string) => request(app).post(`/api/v1/accounting/allocations/${prepareResponse.body.data.id}/approve`).set(bearer(token));
  await approve(owner.token).expect(409);
  const approved = await approve(independentOwner.token).expect(200);
  expect(approved.body.data).toMatchObject({ status: 'approved', prepared_by: owner.userId, approved_by: independentOwner.userId });
  expect(await prisma.treatmentPlanAllocation.count({ where: { organization_id: organization.id, book_id: book.id, status: 'approved' } })).toBe(1);
  const recoveredEvent = await prisma.accountingSourceEvent.findFirst({ where: { organization_id: organization.id, book_id: book.id,
    source_kind: 'procedure', source_id: performedId, status: 'pending' }, orderBy: { source_version: 'desc' } });
  expect(recoveredEvent?.predecessor_id).toBe(heldEvent?.id);
  expect(await prisma.accountingSourceEvent.findUnique({ where: { id: heldEvent!.id } })).toMatchObject({ status: 'superseded' });
  const posted = await runAsOrganization(organization.id, () => appDb.$transaction((tx) => postProcedureDelivery(tx, {
    organizationId: organization.id, bookId: book.id, eventId: recoveredEvent!.id, actorId: independentOwner.userId,
  })));
  expect(posted).toMatchObject({ review: false, replayed: false });
  const postedLines = await prisma.accountingJournalLine.findMany({ where: { journal_id: posted.journalId! } });
  expect(postedLines).toEqual(expect.arrayContaining([
    expect.objectContaining({ account_id: unbilled.id, debit_minor: 2700n, credit_minor: 0n }),
    expect.objectContaining({ account_id: revenue.id, debit_minor: 0n, credit_minor: 2700n }),
  ]));
  const issuedInvoice = await prisma.invoice.create({ data: { organization_id: organization.id, branch_id: branch.id, patient_id: patient.id,
    treatment_plan_id: plan.id, invoice_number: 'INV-ALLOC-01', invoice_date: new Date('2026-12-03'), issued_at: new Date('2026-12-03T13:00:00Z'),
    issued_by: owner.userId, created_by: owner.userId, status: 'issued', file_type: 'cash', bill_as: 'cash', subtotal: 90,
    total: 90, patient_total: 90, insurer_total: 0, tax_amount: 0 } });
  const packageInvoiceLine = await prisma.invoiceItem.create({ data: { organization_id: organization.id, invoice_id: issuedInvoice.id,
    plan_agreement_id: agreement.id, line_kind: 'plan_agreement', description: 'Fixed treatment package', quantity: 1,
    unit_price: 90, discount: 0, total: 90, patient_share: 90, insurer_share: 0, patient_tax: 0, insurer_tax: 0, vat_exempt: true } });
  const invoiceOutcome = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
    captureIssuedInvoice(tx, issuedInvoice, [packageInvoiceLine], branch.id)));
  // #129: `captureIssuedInvoice` reports what issuing did to the ledger instead of returning the source event row; the event is read back by
  // the document it came from, which is the same row this test used to hold in its hand.
  expect(invoiceOutcome).toEqual({ posted: true });
  const invoiceEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { organization_id: organization.id,
    source_kind: 'invoice', source_id: issuedInvoice.id } });
  expect(invoiceEvent.payload).toMatchObject({ earned_minor: '2700', deferred_minor: '6300' });
  const invoicePosting = await runAsOrganization(organization.id, () => appDb.$transaction((tx) => postIssuedInvoice(tx, {
    organizationId: organization.id, bookId: book.id, eventId: invoiceEvent.id, actorId: independentOwner.userId,
  })));
  expect(invoicePosting.review).toBe(false);
  const invoiceJournalLines = await prisma.accountingJournalLine.findMany({ where: { journal_id: invoicePosting.journalId! } });
  expect(invoiceJournalLines).toEqual(expect.arrayContaining([
    expect.objectContaining({ account_id: patientAr.id, debit_minor: 9000n, credit_minor: 0n }),
    expect.objectContaining({ account_id: unbilled.id, debit_minor: 0n, credit_minor: 2700n }),
    expect.objectContaining({ account_id: deferred.id, debit_minor: 0n, credit_minor: 6300n }),
  ]));
  expect(invoiceJournalLines.find((line) => line.account_id === revenue.id)).toBeUndefined();
  expect(await prisma.accountingJournalLine.aggregate({ where: { organization_id: organization.id, account_id: unbilled.id }, _sum: { debit_minor: true, credit_minor: true } }))
    .toMatchObject({ _sum: { debit_minor: 2700n, credit_minor: 2700n } });
  await prisma.plannedProcedure.update({ where: { id: procedures[1].id }, data: { status: 'completed', completed_date: new Date('2026-12-03') } });
  const secondProcedure = { ...procedureEvidence, id: randomUUID(), planned_procedure_id: procedures[1].id,
    performed_at: new Date('2026-12-03T14:00:00Z') };
  const secondEvent = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
    captureProcedureDelivery(tx, secondProcedure, null, branch.id)));
  expect(secondEvent?.payload).toMatchObject({ deferred_delta_minor: '2700', unbilled_delta_minor: '0' });
  const secondPosting = await runAsOrganization(organization.id, () => appDb.$transaction((tx) => postProcedureDelivery(tx, {
    organizationId: organization.id, bookId: book.id, eventId: secondEvent!.id, actorId: independentOwner.userId,
  })));
  const secondJournalLines = await prisma.accountingJournalLine.findMany({ where: { journal_id: secondPosting.journalId! } });
  expect(secondJournalLines).toEqual(expect.arrayContaining([
    expect.objectContaining({ account_id: deferred.id, debit_minor: 2700n, credit_minor: 0n }),
    expect.objectContaining({ account_id: revenue.id, debit_minor: 0n, credit_minor: 2700n }),
  ]));
  expect(secondJournalLines.find((line) => line.account_id === unbilled.id)).toBeUndefined();

  await prisma.plannedProcedure.update({ where: { id: procedures[1].id }, data: { final_price: 55 } });
  await prepare(independentOwner.token, 100, 'equal').expect(409);
  await prisma.plannedProcedure.update({ where: { id: procedures[1].id }, data: { final_price: 50 } });
  const revisionDraft = await prepare(independentOwner.token, 100, 'equal', 'Recognize the approved completed progress to date').expect(200);
  const revisionApproval = await request(app).post(`/api/v1/accounting/allocations/${revisionDraft.body.data.id}/approve`)
    .set(bearer(nextApprover.token)).expect(200);
  expect(revisionApproval.body.data).toMatchObject({ version: 2, status: 'approved', progress_percent: '100' });
  for (const sourceId of [performedId, secondProcedure.id]) {
    const revisionEvent = await prisma.accountingSourceEvent.findFirst({ where: { organization_id: organization.id, book_id: book.id,
      source_kind: 'procedure', source_id: sourceId, status: 'pending' }, orderBy: { source_version: 'desc' } });
    expect(revisionEvent).not.toBeNull();
    const revisionPosting = await runAsOrganization(organization.id, () => appDb.$transaction((tx) => postProcedureDelivery(tx, {
      organizationId: organization.id, bookId: book.id, eventId: revisionEvent!.id, actorId: nextApprover.userId,
    })));
    expect(revisionPosting.review).toBe(false);
    expect(await prisma.accountingJournalLine.findMany({ where: { journal_id: revisionPosting.journalId! } })).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: deferred.id, debit_minor: 1800n, credit_minor: 0n }),
      expect.objectContaining({ account_id: revenue.id, debit_minor: 0n, credit_minor: 1800n }),
    ]));
  }
  const balances = await prisma.accountingJournalLine.groupBy({ by: ['account_id'], where: { organization_id: organization.id,
    account_id: { in: [unbilled.id, deferred.id, revenue.id] } }, _sum: { debit_minor: true, credit_minor: true } });
  expect(balances.find((row) => row.account_id === unbilled.id)?._sum).toMatchObject({ debit_minor: 2700n, credit_minor: 2700n });
  expect(balances.find((row) => row.account_id === deferred.id)?._sum).toMatchObject({ debit_minor: 6300n, credit_minor: 6300n });
  expect(balances.find((row) => row.account_id === revenue.id)?._sum).toMatchObject({ debit_minor: 0n, credit_minor: 9000n });
  const cancelledEvidence = { ...procedureEvidence, status: 'cancelled' };
  const cancellationEvent = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
    captureProcedureDelivery(tx, cancelledEvidence, procedureEvidence, branch.id)));
  expect(cancellationEvent?.payload).toMatchObject({ delta_minor: '-4500', deferred_delta_minor: '-4500', unbilled_delta_minor: '0' });
  const cancellation = await runAsOrganization(organization.id, () => appDb.$transaction((tx) => postProcedureDelivery(tx, {
    organizationId: organization.id, bookId: book.id, eventId: cancellationEvent!.id, actorId: nextApprover.userId,
  })));
  expect(await runAsOrganization(organization.id, () => appDb.$transaction((tx) => postProcedureDelivery(tx, {
    organizationId: organization.id, bookId: book.id, eventId: cancellationEvent!.id, actorId: nextApprover.userId,
  })))).toMatchObject({ journalId: cancellation.journalId, replayed: true });
  const cancellationLines = await prisma.accountingJournalLine.findMany({ where: { journal_id: cancellation.journalId! } });
  expect(cancellationLines).toEqual(expect.arrayContaining([
    expect.objectContaining({ account_id: revenue.id, debit_minor: 4500n, credit_minor: 0n }),
    expect.objectContaining({ account_id: deferred.id, debit_minor: 0n, credit_minor: 4500n }),
  ]));
  expect(agreement.agreed_total.toString()).toBe('90');

  // #255: the guard's own sentence, asserted rather than described. #247's regression turned it into a plpgsql field error
  // (`record "old" has no field "status"`) and every suite stayed green, because nothing read the message.
  const linesBefore = await prisma.treatmentPlanAllocationLine.count({ where: { organization_id: organization.id } });
  const linesRefusal = await runAsOrganization(organization.id, () => prisma.treatmentPlanAllocationLine.deleteMany({ where: { organization_id: organization.id } }))
    .then(() => null, (error: Error) => error.message);
  expect(linesRefusal).toContain('Treatment plan accounting allocations are immutable');
  // And it is the guard speaking, not a column error: Postgres `23514` (check_violation, what the trigger raises) and never
  // `42703` (undefined_column, the shape #247 shipped). The code is asserted rather than the wording, because Prisma's message
  // quotes the surrounding source - a phrase from a comment would match its own assertion.
  expect(linesRefusal).toContain('code: "23514"');
  expect(linesRefusal).not.toContain('code: "42703"');

  // The header is refused as well, but **which** constraint speaks first is Postgres's ordering, not the guard's: this suite leaves a
  // later version pointing at its predecessor, and a referential-integrity trigger (`RI_...`) sorts before the immutability trigger
  // (`treatment_...`), so a superseded header can meet the foreign key (`23503`) before the guard is reached. Asserted as a refusal in
  // the constraint family; the precedence is recorded on the issue rather than pinned here as if the guard decided it.
  const headerRefusal = await runAsOrganization(organization.id, () => prisma.treatmentPlanAllocation.deleteMany({ where: { organization_id: organization.id } }))
    .then(() => null, (error: Error) => error.message);
  expect(headerRefusal).toMatch(/code: "23(514|503)"/);

  // Nothing was deleted by the refusal: the count is the same after both attempts, so a guard that refuses and a guard that quietly
  // allowed the delete and then reported the error cannot look alike.
  expect(await prisma.treatmentPlanAllocationLine.count({ where: { organization_id: organization.id } })).toBe(linesBefore);
  expect(await prisma.treatmentPlanAllocation.count({ where: { organization_id: organization.id } })).toBeGreaterThan(0);

  // The exemption, asserted rather than described: while a tenant deletion is running, the same delete goes through. This is the
  // property that makes a clinic deletable at all - if the guard refused here, no clinic could ever be removed - and it is why the
  // delete runs inside `appDb.$transaction`: `app.organization_id` is set there and nowhere else, and the trigger's exemption reads it.
  const startedAt = new Date('2026-12-20T00:00:00Z');
  await prisma.organization.update({ where: { id: organization.id }, data: { status: 'cancelled' } });
  await prisma.tenantDeletion.create({ data: { organization_id: organization.id, scheduled_for: startedAt, retention_ends_at: startedAt,
    scheduled_by_admin_id: owner.userId, scheduled_reason: 'Allocation guard exemption test', owner_confirmed_by_user_id: owner.userId,
    owner_confirmed_at: startedAt, started_at: startedAt, status: 'running' } });
  const remainingLines = await prisma.treatmentPlanAllocationLine.count({ where: { organization_id: organization.id } });
  expect(remainingLines).toBeGreaterThan(0);
  await expect(runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
    tx.treatmentPlanAllocationLine.deleteMany({ where: { organization_id: organization.id } }))))
    .resolves.toMatchObject({ count: remainingLines });
  expect(await prisma.treatmentPlanAllocationLine.count({ where: { organization_id: organization.id } })).toBe(0);

});
