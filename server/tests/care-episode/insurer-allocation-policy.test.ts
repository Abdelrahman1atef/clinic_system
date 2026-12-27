jest.mock('../../src/config/env', () => ({
  ...jest.requireActual('../../src/config/env'),
  CARE_EPISODE_POLICY_MODE: 'strict',
}));

import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { seedCycleContext, startVisit, today, type CycleContext } from '../cycle/fixtures';
import * as financialRequests from '../../src/modules/care-episode/care-financial-request.repository';
import { processAccountingBatch } from '../../src/modules/accounting/accounting.processor';
import { financialStatement } from '../../src/modules/accounting/financial-reports.service';

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
};

const waitForEpisodeLockWaiters = async (expected: number) => {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const rows = await prisma.$queryRaw<{ count: bigint }[]>`SELECT COUNT(*) AS count FROM pg_locks WHERE NOT granted`;
    if (Number(rows[0]?.count ?? 0n) >= expected) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Expected ${expected} care-episode lock waiter(s) before timeout`);
};

describe('strict visit insurer allocation approvals', () => {
  let ctx: CycleContext;
  let companyId: string;

  /** #974: a book for this clinic, open for the current month, with the three accounts an insurer receipt moves between. */
  const openBook = async () => {
    const book = await prisma.accountingBook.create({ data: { organization_id: ctx.organizationId, currency: 'SAR', minor_digits: 2,
      timezone: 'Asia/Riyadh', fiscal_start_month: 1, cutover_day: new Date('2026-01-01'), stock_method: 'fifo', activated_at: new Date('2026-01-01') } });
    await prisma.accountingPeriod.create({ data: { organization_id: ctx.organizationId, book_id: book.id, start_day: new Date(`${today().slice(0, 7)}-01`) } });
    for (const [code, type, source_mapping] of [['BANK', 'asset', 'bank'], ['UNAPPLIED', 'liability', 'unapplied_insurer'], ['INSURER_AR', 'asset', 'insurer_receivable']] as const) {
      await prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: book.id, code, name_en: code, name_ar: code, type,
        source_mapping, statement_key: code.toLowerCase() } });
    }
  };
  /** Debit minus credit of each account, in minor units, once everything recorded has been posted. */
  const books = async () => {
    await processAccountingBatch({ now: new Date(), batchSize: 20 });
    const lines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId }, include: { account: { select: { source_mapping: true } } } });
    const of = (mapping: string) => Number(lines.filter((line) => line.account.source_mapping === mapping)
      .reduce((sum, line) => sum + line.debit_minor - line.credit_minor, 0n));
    return { bank: of('bank'), unapplied: of('unapplied_insurer'), receivable: of('insurer_receivable') };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Approval Insurer' } })).id;
    for (const [resource, action] of [['invoices', 'update'], ['payments', 'create'], ['care_episodes', 'financial_request']]) {
      const permission = await prisma.permission.findFirstOrThrow({ where: { resource, action } });
      await prisma.rolePermission.upsert({
        where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: permission.id } },
        update: { scope: 'all' },
        create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: permission.id, scope: 'all' },
      });
    }
  }, 60_000);
  afterAll(disconnectDb);

  it('keeps a receipt unapplied until an independent approver executes the exact episode batch', async () => {
    const patient = await prisma.patient.create({ data: {
      branch_id: ctx.branchId, patient_number: 'P-INS-APPROVAL', first_name: 'Strict', last_name: 'Insurer', phone: '+966500008866',
    } });
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Insurer allocation' });
    const invoice = await prisma.invoice.create({ data: {
      organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patient.id, encounter_id: visit.id,
      insurance_company_id: companyId, invoice_date: new Date(), status: 'issued', file_type: 'insurance',
      bill_as: 'coverage', total: 100, insurer_total: 100, insurer_balance: 100,
      patient_total: 0, patient_balance: 0, created_by: ctx.doctor.id,
    } });
    const laterVisit = await startVisit(app, ctx.otherDoctor.token, { patient_id: patient.id, chief_complaint: 'Second insurer episode' });
    const laterInvoice = await prisma.invoice.create({ data: {
      organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patient.id, encounter_id: laterVisit.id,
      insurance_company_id: companyId, invoice_date: new Date(), status: 'issued', file_type: 'insurance',
      bill_as: 'coverage', total: 100, insurer_total: 100, insurer_balance: 100,
      patient_total: 0, patient_balance: 0, created_by: ctx.doctor.id,
    } });
    const sourceEpisode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    const targetEpisode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: laterVisit.id } });
    const creditSourceCreated = await request(app).post('/api/v1/invoices').set(bearer(ctx.accountant.token)).send({
      patient_id: patient.id, items: [{ description: 'Retained credit source', unit_price: '100.00' }],
    });
    expect(creditSourceCreated.status).toBe(201);
    const creditSourceId = creditSourceCreated.body.data.id as string;
    expect((await request(app).post(`/api/v1/invoices/${creditSourceId}/issue`).set(bearer(ctx.accountant.token)).send({})).status).toBe(200);
    expect((await request(app).post(`/api/v1/invoices/${creditSourceId}/payments`).set(bearer(ctx.accountant.token)).send({ amount: '100.00', payment_method: 'cash' })).status).toBe(201);
    const paidCreditSource = await prisma.invoice.findUniqueOrThrow({ where: { id: creditSourceId } });
    await prisma.invoice.update({ where: { id: creditSourceId }, data: {
      credit_patient: Number(paidCreditSource.patient_total.toString()) - 100 + 30, patient_balance: -30,
    } });
    const creditTargetCreated = await request(app).post('/api/v1/invoices').set(bearer(ctx.accountant.token)).send({
      patient_id: patient.id, items: [{ description: 'Retained credit target', unit_price: '100.00' }],
    });
    expect(creditTargetCreated.status).toBe(201);
    const creditTargetId = creditTargetCreated.body.data.id as string;
    expect((await request(app).post(`/api/v1/invoices/${creditTargetId}/issue`).set(bearer(ctx.accountant.token)).send({})).status).toBe(200);
    await prisma.invoice.update({ where: { id: creditSourceId }, data: { encounter_id: visit.id } });
    await prisma.invoice.update({ where: { id: creditTargetId }, data: { encounter_id: laterVisit.id } });
    const creditSource = await prisma.invoice.findUniqueOrThrow({ where: { id: creditSourceId } });
    const creditTarget = await prisma.invoice.findUniqueOrThrow({ where: { id: creditTargetId } });
    const crossEpisodeCredit = await request(app).post(`/api/v1/invoices/${creditSourceId}/settlements`).set(bearer(ctx.doctor.token))
      .set('Idempotency-Key', 'credit-cross-episode-001').send({
        source: { kind: 'existing_credit', reason: 'Apply eligible credit to the intended invoice' },
        disposition: { kind: 'apply', invoice_id: creditTargetId, amount: '20.00' },
      });
    expect(crossEpisodeCredit.status).toBe(201);
    const crossEpisodeRequest = await prisma.careFinancialRequest.findFirstOrThrow({ where: {
      organization_id: ctx.organizationId, request_type: 'patient_credit_application', invoice_id: creditSourceId,
    } });
    expect(crossEpisodeRequest).toMatchObject({ status: 'pending', episode_id: sourceEpisode.id, target_episode_id: targetEpisode.id });
    expect(await prisma.patientCreditApplication.count({ where: { organization_id: ctx.organizationId } })).toBe(0);
    expect(creditSource.patient_balance.toString()).toBe('-30');
    expect(creditTarget.patient_balance.toString()).toBe('115');
    const decideGrant = await prisma.permission.findFirstOrThrow({ where: { resource: 'care_episodes', action: 'financial_decide' } });
    await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: decideGrant.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: decideGrant.id, scope: 'all' },
    });
    const targetQueue = await request(app).get('/api/v1/invoice-credit-requests/target-applications').set(bearer(ctx.otherDoctor.token));
    expect(targetQueue.status).toBe(200);
    expect(targetQueue.body.data.items.map((row: { id: string }) => row.id)).toContain(crossEpisodeRequest.id);
    const sourceTeamTargetQueue = await request(app).get('/api/v1/invoice-credit-requests/target-applications').set(bearer(ctx.doctor.token));
    expect(sourceTeamTargetQueue.status).toBe(200);
    expect(sourceTeamTargetQueue.body.data.items.map((row: { id: string }) => row.id)).not.toContain(crossEpisodeRequest.id);
    const nonRequesterStatus = await request(app).get('/api/v1/invoice-credit-requests/my-applications').set(bearer(ctx.otherDoctor.token));
    expect(nonRequesterStatus.status).toBe(200);
    expect(nonRequesterStatus.body.data.items.map((row: { id: string }) => row.id)).not.toContain(crossEpisodeRequest.id);
    const prematureApproval = await request(app).post(`/api/v1/invoice-credit-requests/${crossEpisodeRequest.id}/approve-application`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Must wait for target consent' });
    expect(prematureApproval.status).toBe(404);
    expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: crossEpisodeRequest.id } })).status).toBe('pending');
    expect((await request(app).post(`/api/v1/invoice-credit-requests/${crossEpisodeRequest.id}/authorize-target`)
      .set(bearer(ctx.doctor.token)).send({})).status).toBe(403);
    const targetConsent = await request(app).post(`/api/v1/invoice-credit-requests/${crossEpisodeRequest.id}/authorize-target`)
      .set(bearer(ctx.otherDoctor.token)).send({});
    expect(targetConsent.status).toBe(200);
    expect(targetConsent.body.data.target_authorized_by_id).toBe(ctx.otherDoctor.id);
    const approvalQueue = await request(app).get('/api/v1/invoice-credit-requests/applications').set(bearer(ctx.accountant.token));
    expect(approvalQueue.status).toBe(200);
    expect(approvalQueue.body.data.items.map((row: { id: string }) => row.id)).toContain(crossEpisodeRequest.id);
    const targetApproverQueue = await request(app).get('/api/v1/invoice-credit-requests/applications').set(bearer(ctx.otherDoctor.token));
    expect(targetApproverQueue.status).toBe(200);
    expect(targetApproverQueue.body.data.items.map((row: { id: string }) => row.id)).not.toContain(crossEpisodeRequest.id);
    const approveCredit = () => request(app).post(`/api/v1/invoice-credit-requests/${crossEpisodeRequest.id}/approve-application`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Both visit teams verified the retained credit' });
    const requestPermission = await prisma.permission.findFirstOrThrow({ where: { resource: 'care_episodes', action: 'financial_request' } });
    const doctorGrant = { role_id: ctx.roles.doctor, permission_id: requestPermission.id };
    const creditLocked = deferred();
    const releaseCredit = deferred();
    const creditHolder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${targetEpisode.id}::uuid FOR UPDATE`;
      creditLocked.resolve();
      await releaseCredit.promise;
    }, { timeout: 60_000 });
    await creditLocked.promise;
    const queuedCredit = approveCredit().then((response) => response);
    try {
      await waitForEpisodeLockWaiters(1);
      await prisma.rolePermission.delete({ where: { role_id_permission_id: doctorGrant } });
      releaseCredit.resolve();
      await creditHolder;
      expect((await queuedCredit).status).toBe(403);
      expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: crossEpisodeRequest.id } })).status).toBe('pending');
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: creditSourceId } })).patient_balance.toString()).toBe('-30');
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: creditTargetId } })).patient_balance.toString()).toBe('115');
    } finally {
      releaseCredit.resolve();
      await Promise.allSettled([creditHolder, queuedCredit]);
      await prisma.rolePermission.upsert({
        where: { role_id_permission_id: doctorGrant }, update: {},
        create: { ...doctorGrant, organization_id: ctx.organizationId, scope: 'all' },
      });
    }
    const restrictedBranch = await prisma.branch.create({ data: {
      organization_id: ctx.organizationId, name: 'Restricted insurer branch', code: 'INSURER-OTHER', is_main: false,
    } });
    await prisma.user.update({ where: { id: ctx.otherDoctor.id }, data: { branch_id: restrictedBranch.id } });
    try {
      expect((await approveCredit()).status).toBe(403);
      expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: crossEpisodeRequest.id } })).status).toBe('pending');
      expect(await prisma.patientCreditApplication.count({ where: { source_invoice_id: creditSourceId } })).toBe(0);
    } finally {
      await prisma.user.update({ where: { id: ctx.otherDoctor.id }, data: { branch_id: ctx.branchId } });
    }
    const approvals = await Promise.all([approveCredit(), approveCredit()]);
    expect(approvals.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(approvals.find(({ status }) => status === 200)?.body.data.amount).toBe('20.00');
    expect(await prisma.patientCreditApplication.count({ where: { organization_id: ctx.organizationId, source_invoice_id: creditSourceId, target_invoice_id: creditTargetId } })).toBe(1);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: creditSourceId } })).patient_balance.toString()).toBe('-10');
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: creditTargetId } })).patient_balance.toString()).toBe('95');
    expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: crossEpisodeRequest.id } })).status).toBe('executed');

    const submitAdditionalCredit = (key: string) => request(app).post(`/api/v1/invoices/${creditSourceId}/settlements`).set(bearer(ctx.doctor.token))
      .set('Idempotency-Key', key).send({
        source: { kind: 'existing_credit', reason: 'Apply remaining eligible credit' },
        disposition: { kind: 'apply', invoice_id: creditTargetId, amount: '5.00' },
      });
    const targetDeclinedRequest = await submitAdditionalCredit('credit-cross-episode-target-declined');
    expect(targetDeclinedRequest.status).toBe(201);
    const targetDeclinedRow = await prisma.careFinancialRequest.findFirstOrThrow({ where: { invoice_id: creditSourceId, status: 'pending', request_type: 'patient_credit_application' } });
    const targetDeclined = await request(app).post(`/api/v1/invoice-credit-requests/${targetDeclinedRow.id}/decline-target`)
      .set(bearer(ctx.otherDoctor.token)).send({ reason: 'Keep this credit for the current treatment plan' });
    if (targetDeclined.status !== 200) throw new Error(`${targetDeclined.status} ${JSON.stringify(targetDeclined.body)}`);
    expect(targetDeclined.status).toBe(200);
    expect(targetDeclined.body.data.status).toBe('rejected');
    const withdrawnRequest = await submitAdditionalCredit('credit-cross-episode-withdrawn');
    expect(withdrawnRequest.status).toBe(201);
    const withdrawnRequestRow = await prisma.careFinancialRequest.findFirstOrThrow({ where: { invoice_id: creditSourceId, status: 'pending', request_type: 'patient_credit_application' } });
    const withdrawnCreditApplication = await request(app).post(`/api/v1/invoice-credit-requests/${withdrawnRequestRow.id}/withdraw-application`)
      .set(bearer(ctx.doctor.token)).send({});
    expect(withdrawnCreditApplication.status).toBe(200);
    expect(withdrawnCreditApplication.body.data.status).toBe('withdrawn');
    const financeRejectedRequest = await submitAdditionalCredit('credit-cross-episode-finance-rejected');
    expect(financeRejectedRequest.status).toBe(201);
    const financeRejectedRow = await prisma.careFinancialRequest.findFirstOrThrow({ where: { invoice_id: creditSourceId, status: 'pending', request_type: 'patient_credit_application' } });
    expect((await request(app).post(`/api/v1/invoice-credit-requests/${financeRejectedRow.id}/authorize-target`)
      .set(bearer(ctx.otherDoctor.token)).send({})).status).toBe(200);
    const financeRejected = await request(app).post(`/api/v1/invoice-credit-requests/${financeRejectedRow.id}/reject-application`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Retain the available amount for a pending refund review' });
    expect(financeRejected.status).toBe(200);
    expect(financeRejected.body.data.status).toBe('rejected');
    expect(await prisma.patientCreditApplication.count({ where: { organization_id: ctx.organizationId, source_invoice_id: creditSourceId, target_invoice_id: creditTargetId } })).toBe(1);
    const myCreditApplications = await request(app).get('/api/v1/invoice-credit-requests/my-applications').set(bearer(ctx.doctor.token));
    expect(myCreditApplications.status).toBe(200);
    expect(myCreditApplications.body.data.items.map((row: { status: string }) => row.status)).toEqual(expect.arrayContaining(['executed', 'withdrawn', 'rejected']));
    const realNow = Date.now;
    let expiredCreditRequestId: string;
    try {
      jest.spyOn(Date, 'now').mockReturnValue(realNow() - 26 * 60 * 60 * 1000);
      const expiredCreditRequest = await submitAdditionalCredit('credit-cross-episode-expired');
      expect(expiredCreditRequest.status).toBe(201);
      const expiredRequest = await prisma.careFinancialRequest.findFirstOrThrow({ where: {
        organization_id: ctx.organizationId, invoice_id: creditSourceId, request_type: 'patient_credit_application', status: 'pending',
      } });
      expiredCreditRequestId = expiredRequest.id;
    } finally {
      jest.restoreAllMocks();
    }
    const pendingTargetQueue = await request(app).get('/api/v1/invoice-credit-requests/target-applications').set(bearer(ctx.otherDoctor.token));
    expect(pendingTargetQueue.status).toBe(200);
    expect(pendingTargetQueue.body.data.items).not.toContainEqual(expect.objectContaining({ id: expiredCreditRequestId! }));
    const expiredSourceQueue = await request(app).get('/api/v1/invoice-credit-requests/my-applications?status=expired').set(bearer(ctx.doctor.token));
    expect(expiredSourceQueue.status).toBe(200);
    expect(expiredSourceQueue.body.data.items).toContainEqual(expect.objectContaining({ id: expiredCreditRequestId!, status: 'expired' }));
    const expiredCreditConsent = await request(app).post(`/api/v1/invoice-credit-requests/${expiredCreditRequestId!}/authorize-target`)
      .set(bearer(ctx.otherDoctor.token)).send({});
    expect(expiredCreditConsent.status).toBe(409);
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: expiredCreditRequestId! } }))
      .toMatchObject({ request_type: 'patient_credit_application', status: 'expired' });
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: creditSourceId } })).patient_balance.toString()).toBe('-10');
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: creditTargetId } })).patient_balance.toString()).toBe('95');
    await openBook();
    const receipt = await request(app).post('/api/v1/insurer-payments').set(bearer(ctx.accountant.token)).send({
      insurance_company_id: companyId, payment_date: today(), amount: '50.00', method: 'bank_transfer', allocations: [],
    });
    expect(receipt.status).toBe(201);
    expect(await books()).toEqual({ bank: 5000, unapplied: -5000, receivable: 0 });
    const paymentId = receipt.body.data.id as string;

    const crossEpisodeBatch = await request(app).post(`/api/v1/insurer-payments/${paymentId}/allocation-requests`).set(bearer(ctx.doctor.token)).send({
      allocations: [{ invoice_id: invoice.id, amount: '10.00' }, { invoice_id: laterInvoice.id, amount: '10.00' }],
      reason: 'Cross-episode batch must be separately authorized', idempotency_key: 'insurer-cross-episode-001',
    });
    expect(crossEpisodeBatch.status).toBe(409);
    const unlinked = await prisma.invoice.create({ data: {
      organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patient.id,
      insurance_company_id: companyId, invoice_date: new Date(), status: 'issued', file_type: 'insurance',
      bill_as: 'coverage', total: 100, insurer_total: 100, insurer_balance: 100,
      patient_total: 0, patient_balance: 0, created_by: ctx.doctor.id,
    } });
    const missingParent = await request(app).post(`/api/v1/insurer-payments/${paymentId}/allocation-requests`).set(bearer(ctx.doctor.token)).send({
      allocations: [{ invoice_id: invoice.id, amount: '10.00' }, { invoice_id: unlinked.id, amount: '10.00' }],
      reason: 'Unlinked invoice must invalidate the entire batch', idempotency_key: 'insurer-unlinked-batch-001',
    });
    expect(missingParent.status).toBe(409);
    expect(await prisma.careFinancialRequest.count({ where: { organization_id: ctx.organizationId, request_type: 'insurer_allocation' } })).toBe(0);
    expect(await prisma.insurerPaymentAllocation.count({ where: { insurer_payment_id: paymentId } })).toBe(0);

    const directAllocation = await request(app).post('/api/v1/insurer-payments').set(bearer(ctx.accountant.token)).send({
      insurance_company_id: companyId, payment_date: today(), amount: '10.00', method: 'bank_transfer', allocations: [{ invoice_id: invoice.id, amount: '10.00' }],
    });
    expect(directAllocation.status).toBe(409);
    expect(await prisma.insurerPayment.count({ where: { organization_id: ctx.organizationId } })).toBe(1);

    const body = { allocations: [{ invoice_id: invoice.id, amount: '40.00' }], reason: 'Apply received insurer funds', idempotency_key: 'insurer-approval-case-001' };
    const submitted = await request(app).post(`/api/v1/insurer-payments/${paymentId}/allocation-requests`).set(bearer(ctx.doctor.token)).send(body);
    expect(submitted.status).toBe(201);
    const requestId = submitted.body.data.id as string;
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { branch_id: restrictedBranch.id } });
    try {
      const lostBranch = await request(app).post(`/api/v1/insurer-payments/allocation-requests/${requestId}/approve`)
        .set(bearer(ctx.accountant.token)).send({ reason: 'Requester no longer works at the invoice branch' });
      expect(lostBranch.status).toBe(409);
      expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe('pending');
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).insurer_balance.toString()).toBe('100');
      expect(await prisma.insurerPaymentAllocation.count({ where: { insurer_payment_id: paymentId } })).toBe(0);
    } finally {
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { branch_id: ctx.branchId } });
    }
    expect(submitted.body.data).toMatchObject({ episode_id: expect.any(String), invoice_id: invoice.id, request_type: 'insurer_allocation', status: 'pending' });
    expect(await prisma.insurerPaymentAllocation.count({ where: { insurer_payment_id: paymentId } })).toBe(0);

    const replay = await request(app).post(`/api/v1/insurer-payments/${paymentId}/allocation-requests`).set(bearer(ctx.doctor.token)).send(body);
    expect(replay.status).toBe(201);
    expect(replay.body.data.id).toBe(requestId);

    for (const [resource, action] of [['invoices', 'update'], ['care_episodes', 'financial_decide']]) {
      const permission = await prisma.permission.findFirstOrThrow({ where: { resource, action } });
      await prisma.rolePermission.upsert({
        where: { role_id_permission_id: { role_id: ctx.roles.receptionist, permission_id: permission.id } },
        update: { scope: 'all' },
        create: { organization_id: ctx.organizationId, role_id: ctx.roles.receptionist, permission_id: permission.id, scope: 'all' },
      });
    }
    const restrictedPatient = await prisma.patient.create({ data: {
      branch_id: restrictedBranch.id, patient_number: 'P-INSURER-OTHER-BRANCH', first_name: 'Other', last_name: 'Insurer', phone: '+966500008867',
    } });
    const restrictedEncounter = await prisma.encounter.create({ data: {
      organization_id: ctx.organizationId, branch_id: restrictedBranch.id, patient_id: restrictedPatient.id,
      provider_id: ctx.doctor.id, created_by: ctx.doctor.id, encounter_number: `E-INS-OTHER-${Date.now()}`, encounter_date: new Date(),
    } });
    const restrictedEpisode = await prisma.careEpisode.create({ data: {
      organization_id: ctx.organizationId, branch_id: restrictedBranch.id, patient_id: restrictedPatient.id,
      encounter_id: restrictedEncounter.id, responsible_provider_id: ctx.doctor.id, booked_provider_id: ctx.doctor.id,
    } });
    const restrictedPayload = { insurer_payment_id: '00000000-0000-4000-8000-000000000001', insurance_company_id: companyId,
      allocations: [{ invoice_id: invoice.id, amount: '1.00', expected_insurer_balance: '100.00' }] };
    const restrictedRequest = await prisma.careFinancialRequest.create({ data: {
      organization_id: ctx.organizationId, branch_id: restrictedBranch.id, episode_id: restrictedEpisode.id,
      request_type: 'insurer_allocation', status: 'pending', payload: restrictedPayload,
      payload_hash: financialRequests.payloadHash(restrictedPayload), requester_id: ctx.doctor.id,
      requester_grants: [{ resource: 'invoices', action: 'update' }, { resource: 'care_episodes', action: 'financial_request' }],
      expected_episode_revision: restrictedEpisode.revision, idempotency_key: 'insurer-other-branch-request',
      reason: 'Other branch request', expires_at: new Date(Date.now() + 60_000),
    } });
    const restrictedReversalPayload = { insurer_payment_id: '00000000-0000-4000-8000-000000000002',
      allocations: [{ allocation_id: '00000000-0000-4000-8000-000000000003', invoice_id: invoice.id,
        amount: '1.00', expected_insurer_balance: '100.00' }] };
    const restrictedReversalRequest = await prisma.careFinancialRequest.create({ data: {
      organization_id: ctx.organizationId, branch_id: restrictedBranch.id, episode_id: restrictedEpisode.id,
      request_type: 'insurer_reversal', status: 'pending', payload: restrictedReversalPayload,
      payload_hash: financialRequests.payloadHash(restrictedReversalPayload), requester_id: ctx.doctor.id,
      requester_grants: [{ resource: 'invoices', action: 'update' }, { resource: 'care_episodes', action: 'financial_request' }],
      expected_episode_revision: restrictedEpisode.revision, idempotency_key: 'insurer-other-branch-reversal',
      reason: 'Other branch reversal', expires_at: new Date(Date.now() + 60_000),
    } });
    const allocationQueue = await request(app).get('/api/v1/insurer-payments/allocation-requests').set(bearer(ctx.receptionist.token));
    expect(allocationQueue.status).toBe(200);
    expect(allocationQueue.body.data.map((row: { id: string }) => row.id)).toContain(requestId);
    expect(allocationQueue.body.data.map((row: { id: string }) => row.id)).not.toContain(restrictedRequest.id);
    const myAllocationRequests = await request(app).get('/api/v1/insurer-payments/allocation-requests/mine').set(bearer(ctx.doctor.token));
    expect(myAllocationRequests.status).toBe(200);
    expect(myAllocationRequests.body.data.map((row: { id: string }) => row.id)).toContain(requestId);
    expect(myAllocationRequests.body.data.map((row: { id: string }) => row.id)).not.toContain(restrictedRequest.id);
    const reversalQueue = await request(app).get('/api/v1/insurer-payments/reversal-requests').set(bearer(ctx.receptionist.token));
    expect(reversalQueue.status).toBe(200);
    expect(reversalQueue.body.data.map((row: { id: string }) => row.id)).not.toContain(restrictedReversalRequest.id);
    const myReversalRequests = await request(app).get('/api/v1/insurer-payments/reversal-requests/mine').set(bearer(ctx.doctor.token));
    expect(myReversalRequests.status).toBe(200);
    expect(myReversalRequests.body.data.map((row: { id: string }) => row.id)).not.toContain(restrictedReversalRequest.id);
    const restrictedReject = await request(app).post(`/api/v1/insurer-payments/allocation-requests/${restrictedRequest.id}/reject`)
      .set(bearer(ctx.receptionist.token)).send({ reason: 'Outside branch assignment' });
    expect(restrictedReject.status).toBe(404);
    const restrictedWithdraw = await request(app).post(`/api/v1/insurer-payments/allocation-requests/${restrictedRequest.id}/withdraw`)
      .set(bearer(ctx.doctor.token)).send({});
    expect(restrictedWithdraw.status).toBe(404);
    const restrictedReversalReject = await request(app).post(`/api/v1/insurer-payments/reversal-requests/${restrictedReversalRequest.id}/reject`)
      .set(bearer(ctx.receptionist.token)).send({ reason: 'Outside branch assignment' });
    expect(restrictedReversalReject.status).toBe(404);
    const restrictedReversalWithdraw = await request(app).post(`/api/v1/insurer-payments/reversal-requests/${restrictedReversalRequest.id}/withdraw`)
      .set(bearer(ctx.doctor.token)).send({});
    expect(restrictedReversalWithdraw.status).toBe(404);
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: restrictedRequest.id } })).toMatchObject({ status: 'pending' });
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: restrictedReversalRequest.id } })).toMatchObject({ status: 'pending' });

    expect((await request(app).post(`/api/v1/insurer-payments/allocation-requests/${requestId}/approve`).set(bearer(ctx.doctor.token)).send({})).status).toBe(403);
    expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe('pending');

    const approverLocked = deferred();
    const releaseApprover = deferred();
    const approverHolder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${sourceEpisode.id}::uuid FOR UPDATE`;
      approverLocked.resolve();
      await releaseApprover.promise;
    }, { timeout: 60_000 });
    await approverLocked.promise;
    const queuedApprover = request(app).post(`/api/v1/insurer-payments/allocation-requests/${requestId}/approve`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Deactivated approver must not execute' }).then((response) => response);
    try {
      await waitForEpisodeLockWaiters(1);
      await prisma.user.update({ where: { id: ctx.accountant.id }, data: { status: 'inactive' } });
      releaseApprover.resolve();
      await approverHolder;
      const denied = await queuedApprover;
      expect(denied.status).toBe(403);
      expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe('pending');
      expect(await prisma.insurerPaymentAllocation.count({ where: { insurer_payment_id: paymentId } })).toBe(0);
    } finally {
      releaseApprover.resolve();
      await approverHolder.catch(() => undefined);
      await queuedApprover.catch(() => undefined);
      await prisma.user.update({ where: { id: ctx.accountant.id }, data: { status: 'active' } });
    }

    const requesterLocked = deferred();
    const releaseRequester = deferred();
    const requesterHolder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${sourceEpisode.id}::uuid FOR UPDATE`;
      requesterLocked.resolve();
      await releaseRequester.promise;
    }, { timeout: 60_000 });
    await requesterLocked.promise;
    const queuedRequesterApproval = request(app).post(`/api/v1/insurer-payments/allocation-requests/${requestId}/approve`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Revoked requester must not execute' }).then((response) => response);
    try {
      await waitForEpisodeLockWaiters(1);
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { status: 'inactive' } });
      releaseRequester.resolve();
      await requesterHolder;
      const denied = await queuedRequesterApproval;
      expect(denied.status).toBe(409);
      expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe('pending');
      expect(await prisma.insurerPaymentAllocation.count({ where: { insurer_payment_id: paymentId } })).toBe(0);
    } finally {
      releaseRequester.resolve();
      await requesterHolder.catch(() => undefined);
      await queuedRequesterApproval.catch(() => undefined);
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { status: 'active' } });
    }

    const decisionPermission = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'care_episodes', action: 'financial_decide' } } });
    const permissionLocked = deferred();
    const releasePermission = deferred();
    const permissionHolder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${sourceEpisode.id}::uuid FOR UPDATE`;
      permissionLocked.resolve();
      await releasePermission.promise;
    }, { timeout: 60_000 });
    await permissionLocked.promise;
    const queuedWithoutDecisionGrant = request(app).post(`/api/v1/insurer-payments/allocation-requests/${requestId}/approve`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Grant removed before approval resumes' }).then((response) => response);
    try {
      await waitForEpisodeLockWaiters(1);
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM roles WHERE id = ${ctx.roles.accountant}::uuid FOR UPDATE`;
        await tx.rolePermission.delete({ where: { role_id_permission_id: { role_id: ctx.roles.accountant, permission_id: decisionPermission.id } } });
      });
      releasePermission.resolve();
      await permissionHolder;
      expect((await queuedWithoutDecisionGrant).status).toBe(403);
      expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe('pending');
      expect(await prisma.insurerPaymentAllocation.count({ where: { insurer_payment_id: paymentId } })).toBe(0);
    } finally {
      releasePermission.resolve();
      await permissionHolder.catch(() => undefined);
      await queuedWithoutDecisionGrant.catch(() => undefined);
      await prisma.rolePermission.upsert({
        where: { role_id_permission_id: { role_id: ctx.roles.accountant, permission_id: decisionPermission.id } },
        update: { scope: 'all' },
        create: { organization_id: ctx.organizationId, role_id: ctx.roles.accountant, permission_id: decisionPermission.id, scope: 'all' },
      });
    }

    const approveAllocation = () => request(app).post(`/api/v1/insurer-payments/allocation-requests/${requestId}/approve`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Receipt and invoice verified' });
    const allocationResults = await Promise.all([approveAllocation(), approveAllocation()]);
    expect(allocationResults.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(allocationResults.find(({ status }) => status === 200)?.body.data.status).toBe('executed');
    const allocations = await prisma.insurerPaymentAllocation.findMany({ where: { insurer_payment_id: paymentId, invoice_id: invoice.id } });
    expect(allocations).toHaveLength(1);
    expect(Number(allocations[0].amount.toString())).toBe(40);
    const settled = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id }, select: { insurer_paid: true, insurer_balance: true } });
    expect(Number(settled.insurer_paid.toString())).toBe(40);
    expect(Number(settled.insurer_balance.toString())).toBe(60);
    // #974: approved twice at once and recorded once. The money moves to the invoice's receivable, and the bank is not touched.
    expect(await books()).toEqual({ bank: 5000, unapplied: -1000, receivable: -4000 });
    const book = await prisma.accountingBook.findUniqueOrThrow({ where: { organization_id: ctx.organizationId } });
    const aging = await prisma.$transaction((tx) => financialStatement(tx, { organizationId: ctx.organizationId, bookId: book.id, kind: 'receivable_aging', through: today(), language: 'en' }));
    expect(aging.rows).toEqual([expect.objectContaining({ payer: 'insurer', reference_id: invoice.id, balance_minor: '-4000' })]);

    const expiredAt = Date.now() - 25 * 60 * 60 * 1000;
    const allocationRequestTime = jest.spyOn(Date, 'now').mockReturnValue(expiredAt);
    let expiredAllocation: { id: string };
    try {
      expiredAllocation = await prisma.$transaction((tx) => financialRequests.create(tx, {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, episode_id: sourceEpisode.id, invoice_id: invoice.id,
        request_type: 'insurer_allocation', payload: { insurer_payment_id: paymentId, insurance_company_id: companyId,
          allocations: [{ invoice_id: invoice.id, amount: '5.00', expected_insurer_balance: '60' }] },
        requester_id: ctx.doctor.id, requester_grants: [{ resource: 'invoices', action: 'update' }, { resource: 'care_episodes', action: 'financial_request' }],
        expected_episode_revision: sourceEpisode.revision, idempotency_key: 'insurer-allocation:expired-001', reason: 'This request expired before review',
      }));
    } finally { allocationRequestTime.mockRestore(); }
    const remainingReceipt = await request(app).post(`/api/v1/insurer-payments/${paymentId}/allocation-requests`)
      .set(bearer(ctx.doctor.token)).send({
        allocations: [{ invoice_id: invoice.id, amount: '10.00' }], reason: 'Expired requests no longer reserve funds',
        idempotency_key: 'insurer-allocation-released-001',
      }).expect(201);
    await request(app).post(`/api/v1/insurer-payments/allocation-requests/${remainingReceipt.body.data.id}/withdraw`)
      .set(bearer(ctx.doctor.token)).send({}).expect(200);
    const expiredAllocationDecision = await request(app).post(`/api/v1/insurer-payments/allocation-requests/${expiredAllocation.id}/approve`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Cannot execute an expired request' });
    expect(expiredAllocationDecision.status).toBe(409);
    expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: expiredAllocation.id } })).status).toBe('expired');
    expect(await prisma.insurerPaymentAllocation.count({ where: { insurer_payment_id: paymentId, invoice_id: invoice.id } })).toBe(1);

    const extraAllocation = await request(app).post(`/api/v1/insurer-payments/${paymentId}/allocation-requests`).set(bearer(ctx.doctor.token)).send({
      allocations: [{ invoice_id: invoice.id, amount: '5.00' }], reason: 'Additional invoice allocation', idempotency_key: 'insurer-allocation-withdraw-001',
    }).expect(201);
    const withdrawnAllocation = await request(app).post(`/api/v1/insurer-payments/allocation-requests/${extraAllocation.body.data.id}/withdraw`)
      .set(bearer(ctx.doctor.token)).send({}).expect(200);
    expect(withdrawnAllocation.body.data.status).toBe('withdrawn');
    const rejectedAllocation = await request(app).post(`/api/v1/insurer-payments/${paymentId}/allocation-requests`).set(bearer(ctx.doctor.token)).send({
      allocations: [{ invoice_id: invoice.id, amount: '5.00' }], reason: 'Request additional invoice allocation', idempotency_key: 'insurer-allocation-reject-001',
    }).expect(201);
    const declinedAllocation = await request(app).post(`/api/v1/insurer-payments/allocation-requests/${rejectedAllocation.body.data.id}/reject`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'The receipt is reserved for another invoice' }).expect(200);
    expect(declinedAllocation.body.data.status).toBe('rejected');
    expect(await prisma.insurerPaymentAllocation.count({ where: { insurer_payment_id: paymentId, invoice_id: invoice.id } })).toBe(1);

    const directReversal = await request(app).post(`/api/v1/insurer-payments/${paymentId}/reverse`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Direct reversal is not allowed' });
    expect(directReversal.status).toBe(409);
    expect((await prisma.insurerPayment.findUniqueOrThrow({ where: { id: paymentId } })).reversed_at).toBeNull();
    const listedPayments = await request(app).get(`/api/v1/insurer-payments?insurance_company_id=${companyId}`).set(bearer(ctx.accountant.token));
    expect(listedPayments.status).toBe(200);
    expect(listedPayments.body.data.items.find((item: { id: string }) => item.id === paymentId).can_reverse_directly).toBe(false);
    const currentAllocations = await prisma.insurerPaymentAllocation.findMany({ where: { insurer_payment_id: paymentId }, orderBy: { invoice_id: 'asc' } });
    const reversalRequestTime = jest.spyOn(Date, 'now').mockReturnValue(expiredAt);
    let expiredReversal: { id: string };
    try {
      expiredReversal = await prisma.$transaction((tx) => financialRequests.create(tx, {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, episode_id: sourceEpisode.id, invoice_id: invoice.id,
        request_type: 'insurer_reversal', payload: { insurer_payment_id: paymentId, allocations: currentAllocations.map((allocation) => ({
          allocation_id: allocation.id, invoice_id: allocation.invoice_id, amount: allocation.amount.toString(), expected_insurer_balance: '60',
        })) },
        requester_id: ctx.doctor.id, requester_grants: [{ resource: 'invoices', action: 'update' }, { resource: 'care_episodes', action: 'financial_request' }],
        expected_episode_revision: sourceEpisode.revision, idempotency_key: 'insurer-reversal:expired-001', reason: 'This reversal request expired before review',
      }));
    } finally { reversalRequestTime.mockRestore(); }
    const expiredReversalDecision = await request(app).post(`/api/v1/insurer-payments/reversal-requests/${expiredReversal.id}/approve`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Cannot execute an expired request' });
    expect(expiredReversalDecision.status).toBe(409);
    expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: expiredReversal.id } })).status).toBe('expired');
    expect((await prisma.insurerPayment.findUniqueOrThrow({ where: { id: paymentId } })).reversed_at).toBeNull();

    const rejectedReversal = await request(app).post(`/api/v1/insurer-payments/${paymentId}/reversal-requests`).set(bearer(ctx.doctor.token)).send({
      reason: 'Request receipt reversal for review', idempotency_key: 'insurer-reversal-reject-001',
    }).expect(201);
    const declinedReversal = await request(app).post(`/api/v1/insurer-payments/reversal-requests/${rejectedReversal.body.data.id}/reject`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'The receipt was reconciled correctly' }).expect(200);
    expect(declinedReversal.body.data.status).toBe('rejected');
    const withdrawnReversal = await request(app).post(`/api/v1/insurer-payments/${paymentId}/reversal-requests`).set(bearer(ctx.doctor.token)).send({
      reason: 'Request receipt reversal after duplicate posting', idempotency_key: 'insurer-reversal-withdraw-001',
    }).expect(201);
    const withdrawn = await request(app).post(`/api/v1/insurer-payments/reversal-requests/${withdrawnReversal.body.data.id}/withdraw`)
      .set(bearer(ctx.doctor.token)).send({}).expect(200);
    expect(withdrawn.body.data.status).toBe('withdrawn');

    const reversal = await request(app).post(`/api/v1/insurer-payments/${paymentId}/reversal-requests`).set(bearer(ctx.doctor.token)).send({
      reason: 'Insurer returned the transfer', idempotency_key: 'insurer-reversal-case-001',
    });
    expect(reversal.status).toBe(201);
    expect(reversal.body.data).toMatchObject({ request_type: 'insurer_reversal', status: 'pending' });
    expect((await prisma.insurerPayment.findUniqueOrThrow({ where: { id: paymentId } })).reversed_at).toBeNull();
    await request(app).post(`/api/v1/insurer-payments/${invoice.id}/reversal-requests`).set(bearer(ctx.doctor.token)).send({
      reason: 'Insurer returned the transfer', idempotency_key: 'insurer-reversal-case-001',
    }).expect(409);
    const approveReversal = () => request(app).post(`/api/v1/insurer-payments/reversal-requests/${reversal.body.data.id}/approve`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Return verified' });
    const reversalResults = await Promise.all([approveReversal(), approveReversal()]);
    expect(reversalResults.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(reversalResults.find(({ status }) => status === 200)?.body.data.status).toBe('executed');
    expect((await prisma.insurerPayment.findUniqueOrThrow({ where: { id: paymentId } })).reversed_at).toBeInstanceOf(Date);
    const restored = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id }, select: { insurer_paid: true, insurer_balance: true } });
    expect(Number(restored.insurer_paid.toString())).toBe(0);
    expect(Number(restored.insurer_balance.toString())).toBe(100);
    expect(await books()).toEqual({ bank: 0, unapplied: 0, receivable: 0 });

    expect((await submitAdditionalCredit('credit-cross-episode-target-completed')).status).toBe(201);
    const pendingAtCompletion = await prisma.careFinancialRequest.findFirstOrThrow({ where: {
      invoice_id: creditSourceId, status: 'pending', request_type: 'patient_credit_application', target_episode_id: targetEpisode.id,
    } });
    await prisma.encounter.update({ where: { id: laterVisit.id }, data: { visit_category: 'new_consultation' } });
    expect((await request(app).post(`/api/v1/encounters/${laterVisit.id}/complete`).set(bearer(ctx.otherDoctor.token)).send({})).status).toBe(200);
    expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: pendingAtCompletion.id } })).status).toBe('invalidated');
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: creditSourceId } })).patient_balance.toString()).toBe('-10');
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: creditTargetId } })).patient_balance.toString()).toBe('95');
  });
});
