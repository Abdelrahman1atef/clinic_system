jest.mock('../../src/config/env', () => ({
  ...jest.requireActual('../../src/config/env'),
  CARE_EPISODE_POLICY_MODE: 'strict',
}));

import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { payloadHash } from '../../src/modules/care-episode/care-financial-request.service';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

describe('strict visit manual-credit approvals', () => {
  let ctx: CycleContext;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
  }, 60_000);
  afterAll(disconnectDb);

  it('queues exact amounts and executes once through an independent approver', async () => {
    const requestGrant = await prisma.permission.findFirstOrThrow({ where: { resource: 'care_episodes', action: 'financial_request' } });
    await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: requestGrant.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: requestGrant.id, scope: 'all' },
    });
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-STRICT-MANUAL-CREDIT', first_name: 'Strict', last_name: 'Credit', phone: '+966500008899' },
    });
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Billing correction' });
    const procedure = await request(app).post(`/api/v1/encounters/${visit.id}/procedures`).set(bearer(ctx.doctor.token))
      .send({ name: 'Filling', unit_price: '100.00' });
    expect(procedure.status).toBe(201);
    const secondProcedure = await request(app).post(`/api/v1/encounters/${visit.id}/procedures`).set(bearer(ctx.doctor.token))
      .send({ name: 'Cleaning', unit_price: '50.00' });
    expect(secondProcedure.status).toBe(201);
    const completed = await request(app).post(`/api/v1/encounters/${visit.id}/complete`).set(bearer(ctx.doctor.token)).send({});
    expect(completed.status).toBe(200);
    const invoiceId = completed.body.data.invoice_id as string;
    expect((await request(app).post(`/api/v1/invoices/${invoiceId}/issue`).set(bearer(ctx.accountant.token)).send({})).status).toBe(200);

    const returnRequested = await request(app).post(`/api/v1/invoices/${invoiceId}/credit-notes`).set(bearer(ctx.doctor.token))
      .set('Idempotency-Key', 'strict-return-from-credit-dialog-01').send({
        reason: 'Cancelled the second procedure', procedure_id: secondProcedure.body.data.id,
      });
    expect(returnRequested.status).toBe(201);
    expect(returnRequested.body.data).toMatchObject({ kind: 'whole', status: 'requested', procedure: { id: secondProcedure.body.data.id } });
    expect(await prisma.procedureReturnRequest.count({ where: { invoice_id: invoiceId, procedure_id: secondProcedure.body.data.id } })).toBe(1);

    const key = 'strict-manual-credit-001';
    const body = { reason: 'Correct an overcharge', patient_amount: '10.00', insurer_amount: null };
    const submitted = await request(app).post(`/api/v1/invoices/${invoiceId}/credit-notes`).set(bearer(ctx.doctor.token))
      .set('Idempotency-Key', key).send(body);
    expect(submitted.status).toBe(201);
    expect(submitted.body.data).toMatchObject({ invoice_id: invoiceId, request_type: 'manual_credit', status: 'pending' });
    const id = submitted.body.data.id as string;
    const replay = await request(app).post(`/api/v1/invoices/${invoiceId}/credit-notes`).set(bearer(ctx.doctor.token))
      .set('Idempotency-Key', key).send(body);
    expect(replay.status).toBe(201);
    expect(replay.body.data.id).toBe(id);
    const row = await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ request_type: 'manual_credit', status: 'pending', requester_id: ctx.doctor.id, invoice_id: invoiceId });
    expect(row.payload_hash).toBe(payloadHash(row.payload));
    expect(row.expected_episode_revision).toBe(1);
    expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(0);

    const decisionGrants = await prisma.permission.findMany({
      where: { OR: [{ resource: 'invoices', action: 'update' }, { resource: 'care_episodes', action: 'financial_decide' }] },
    });
    for (const permission of decisionGrants) await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: permission.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: permission.id, scope: 'all' },
    });
    const selfApproval = await request(app).post(`/api/v1/invoice-credit-requests/${id}/approve`).set(bearer(ctx.doctor.token)).send({});
    expect(selfApproval.status).toBe(403);
    expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id } })).status).toBe('pending');

    const approved = await request(app).post(`/api/v1/invoice-credit-requests/${id}/approve`).set(bearer(ctx.accountant.token)).send({ reason: 'Verified the correction' });
    expect(approved.status).toBe(200);
    expect(approved.body.data.credit_number).toBeDefined();
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'executed', decided_by_id: ctx.accountant.id, execution_reference: expect.any(String),
    });
    expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(1);
  });
});
