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

describe('strict visit insurer allocation approvals', () => {
  let ctx: CycleContext;
  let companyId: string;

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
    const laterVisit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Second insurer episode' });
    const laterInvoice = await prisma.invoice.create({ data: {
      organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patient.id, encounter_id: laterVisit.id,
      insurance_company_id: companyId, invoice_date: new Date(), status: 'issued', file_type: 'insurance',
      bill_as: 'coverage', total: 100, insurer_total: 100, insurer_balance: 100,
      patient_total: 0, patient_balance: 0, created_by: ctx.doctor.id,
    } });
    await prisma.invoice.update({ where: { id: invoice.id }, data: { patient_total: 100, patient_balance: -30 } });
    const crossEpisodeCredit = await request(app).post(`/api/v1/invoices/${invoice.id}/settlements`).set(bearer(ctx.doctor.token))
      .set('Idempotency-Key', 'credit-cross-episode-001').send({
        source: { kind: 'existing_credit', reason: 'Apply eligible credit to the intended invoice' },
        disposition: { kind: 'apply', invoice_id: laterInvoice.id, amount: '20.00' },
      });
    expect(crossEpisodeCredit.status).toBe(409);
    expect(await prisma.patientCreditApplication.count({ where: { organization_id: ctx.organizationId } })).toBe(0);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: laterInvoice.id } })).patient_balance.toString()).toBe('0');
    const receipt = await request(app).post('/api/v1/insurer-payments').set(bearer(ctx.accountant.token)).send({
      insurance_company_id: companyId, payment_date: today(), amount: '50.00', method: 'bank_transfer', allocations: [],
    });
    expect(receipt.status).toBe(201);
    const paymentId = receipt.body.data.id as string;

    const crossEpisodeBatch = await request(app).post(`/api/v1/insurer-payments/${paymentId}/allocation-requests`).set(bearer(ctx.doctor.token)).send({
      allocations: [{ invoice_id: invoice.id, amount: '10.00' }, { invoice_id: laterInvoice.id, amount: '10.00' }],
      reason: 'Cross-episode batch must be separately authorized', idempotency_key: 'insurer-cross-episode-001',
    });
    expect(crossEpisodeBatch.status).toBe(409);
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
    expect(submitted.body.data).toMatchObject({ episode_id: expect.any(String), invoice_id: invoice.id, request_type: 'insurer_allocation', status: 'pending' });
    expect(await prisma.insurerPaymentAllocation.count({ where: { insurer_payment_id: paymentId } })).toBe(0);

    const replay = await request(app).post(`/api/v1/insurer-payments/${paymentId}/allocation-requests`).set(bearer(ctx.doctor.token)).send(body);
    expect(replay.status).toBe(201);
    expect(replay.body.data.id).toBe(requestId);

    const decideGrant = await prisma.permission.findFirstOrThrow({ where: { resource: 'care_episodes', action: 'financial_decide' } });
    await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: decideGrant.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: decideGrant.id, scope: 'all' },
    });
    expect((await request(app).post(`/api/v1/insurer-payments/allocation-requests/${requestId}/approve`).set(bearer(ctx.doctor.token)).send({})).status).toBe(403);
    expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe('pending');

    const approved = await request(app).post(`/api/v1/insurer-payments/allocation-requests/${requestId}/approve`).set(bearer(ctx.accountant.token)).send({ reason: 'Receipt and invoice verified' });
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe('executed');
    const allocations = await prisma.insurerPaymentAllocation.findMany({ where: { insurer_payment_id: paymentId, invoice_id: invoice.id } });
    expect(allocations).toHaveLength(1);
    expect(Number(allocations[0].amount.toString())).toBe(40);
    const settled = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id }, select: { insurer_paid: true, insurer_balance: true } });
    expect(Number(settled.insurer_paid.toString())).toBe(40);
    expect(Number(settled.insurer_balance.toString())).toBe(60);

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
    const reversed = await request(app).post(`/api/v1/insurer-payments/reversal-requests/${reversal.body.data.id}/approve`).set(bearer(ctx.accountant.token)).send({ reason: 'Return verified' });
    expect(reversed.status).toBe(200);
    expect(reversed.body.data.status).toBe('executed');
    expect((await prisma.insurerPayment.findUniqueOrThrow({ where: { id: paymentId } })).reversed_at).toBeInstanceOf(Date);
    const restored = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id }, select: { insurer_paid: true, insurer_balance: true } });
    expect(Number(restored.insurer_paid.toString())).toBe(0);
    expect(Number(restored.insurer_balance.toString())).toBe(100);
  });
});
