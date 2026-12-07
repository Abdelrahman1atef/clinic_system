jest.mock('../../src/config/env', () => ({
  ...jest.requireActual('../../src/config/env'),
  CARE_EPISODE_POLICY_MODE: 'strict',
}));

import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { invalidatePendingForEncounter } from '../../src/modules/care-episode/care-episode.lifecycle';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';
import { payloadHash } from '../../src/modules/care-episode/care-financial-request.service';

describe('care episode procedure return approval policy', () => {
  let ctx: CycleContext;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
  }, 60_000);
  afterAll(disconnectDb);

  it('locks the request to the current episode revision, requires an independent approver and preserves the requested amount', async () => {
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-STRICT-RETURN', first_name: 'Strict', last_name: 'Return', phone: '+966500008877' },
    });
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Pain' });
    const procedure = await request(app).post(`/api/v1/encounters/${visit.id}/procedures`).set(bearer(ctx.doctor.token))
      .send({ name: 'Filling', unit_price: '100.00' });
    expect(procedure.status).toBe(201);
    const completed = await request(app).post(`/api/v1/encounters/${visit.id}/complete`).set(bearer(ctx.doctor.token)).send({});
    expect(completed.status).toBe(200);
    const invoiceId = completed.body.data.invoice_id as string;
    expect((await request(app).post(`/api/v1/invoices/${invoiceId}/issue`).set(bearer(ctx.accountant.token)).send({})).status).toBe(200);

    const requestGrant = await prisma.permission.findFirstOrThrow({ where: { resource: 'care_episodes', action: 'financial_request' } });
    await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: requestGrant.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: requestGrant.id, scope: 'all' },
    });

    const requested = await request(app).post(`/api/v1/procedures/${procedure.body.data.id}/return-requests`).set(bearer(ctx.doctor.token))
      .send({ reason: 'Charged by mistake', kind: 'whole' });
    expect(requested.status).toBe(201);
    const persisted = await prisma.procedureReturnRequest.findUniqueOrThrow({ where: { id: requested.body.data.id } });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    expect(persisted.expected_episode_revision).toBe(episode.revision);
    expect(persisted.care_financial_request_id).toBeTruthy();
    const financialRequest = await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: persisted.care_financial_request_id! } });
    expect(financialRequest).toMatchObject({ request_type: 'procedure_return', status: 'pending', requester_id: ctx.doctor.id,
      invoice_id: persisted.invoice_id, expected_episode_revision: episode.revision });
    expect(financialRequest.payload_hash).toBe(payloadHash(financialRequest.payload));
    expect(financialRequest.payload).toMatchObject({ legacy_request_id: persisted.id, procedure_id: persisted.procedure_id,
      invoice_item_id: persisted.invoice_item_id, kind: 'whole', reason: 'Charged by mistake', disposition: { kind: 'retain' } });

    const doctorCanDecide = await prisma.permission.findMany({
      where: { OR: [{ resource: 'invoices', action: 'update' }, { resource: 'care_episodes', action: 'financial_decide' },
        { resource: 'care_episodes', action: 'financial_request' }] },
    });
    for (const permission of doctorCanDecide) {
      await prisma.rolePermission.upsert({
        where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: permission.id } },
        update: { scope: 'all' },
        create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: permission.id, scope: 'all' },
      });
    }
    const selfDecision = await request(app).post(`/api/v1/return-requests/${persisted.id}/approve`).set(bearer(ctx.doctor.token)).send({});
    expect(selfDecision.status).toBe(403);

    const changedAmount = await request(app).post(`/api/v1/return-requests/${persisted.id}/approve`).set(bearer(ctx.accountant.token))
      .send({ patient_amount: '1.00' });
    expect(changedAmount.status).toBe(409);
    expect((await prisma.procedureReturnRequest.findUniqueOrThrow({ where: { id: persisted.id } })).status).toBe('requested');
    expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(0);

    const approved = await request(app).post(`/api/v1/return-requests/${persisted.id}/approve`).set(bearer(ctx.accountant.token)).send({});
    expect(approved.status).toBe(200);
    expect(approved.body.data.request.status).toBe('approved');
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: persisted.care_financial_request_id! } }))
      .toMatchObject({ status: 'executed', decided_by_id: ctx.accountant.id, execution_reference: approved.body.data.credit_note.id });
    expect((await prisma.procedure.findUniqueOrThrow({ where: { id: procedure.body.data.id } })).status).toBe('cancelled');
  });

  it('queues all strict-mode episode discounts and applies the immutable request after independent approval', async () => {
    const grants = await prisma.permission.findMany({
      where: { OR: [
        { resource: 'invoices', action: 'discount' },
        { resource: 'care_episodes', action: 'financial_request' },
      ] },
    });
    for (const permission of grants) {
      await prisma.rolePermission.upsert({
        where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: permission.id } },
        update: { scope: 'all' },
        create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: permission.id, scope: 'all' },
      });
    }
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-STRICT-DISCOUNT', first_name: 'Strict', last_name: 'Discount', phone: '+966500008878' },
    });
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Review' });
    const procedure = await request(app).post(`/api/v1/encounters/${visit.id}/procedures`).set(bearer(ctx.doctor.token))
      .send({ name: 'Cleaning', unit_price: '100.00' });
    expect(procedure.status).toBe(201);
    const completed = await request(app).post(`/api/v1/encounters/${visit.id}/complete`).set(bearer(ctx.doctor.token)).send({});
    expect(completed.status).toBe(200);
    const invoiceId = completed.body.data.invoice_id as string;
    expect((await request(app).post(`/api/v1/invoices/${invoiceId}/issue`).set(bearer(ctx.accountant.token)).send({})).status).toBe(200);
    const issued = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    expect((await request(app).post(`/api/v1/invoices/${invoiceId}/payments`).set(bearer(ctx.accountant.token))
      .send({ amount: issued.patient_balance.toString(), payment_method: 'cash' })).status).toBe(201);

    const submitted = await request(app).post(`/api/v1/invoices/${invoiceId}/settlements`).set(bearer(ctx.doctor.token))
      .set('Idempotency-Key', 'strict-discount-001')
      .send({ source: { kind: 'post_payment_discount', amount: '5.00', reason: 'Correction' }, disposition: { kind: 'retain' } });
    expect(submitted.status).toBe(201);
    const id = submitted.body.data.discount_request.id as string;
    const saved = await prisma.invoiceDiscountRequest.findUniqueOrThrow({ where: { id } });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    expect(saved.expected_episode_revision).toBe(episode.revision);
    expect(saved.care_financial_request_id).toBeTruthy();
    const financialRequest = await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: saved.care_financial_request_id! } });
    expect(financialRequest).toMatchObject({ request_type: 'discount', status: 'pending', requester_id: ctx.doctor.id,
      invoice_id: invoiceId, expected_episode_revision: episode.revision });
    expect(financialRequest.payload_hash).toBe(payloadHash(financialRequest.payload));
    expect(financialRequest.payload).toMatchObject({ legacy_request_id: id, settlement_id: saved.settlement_id,
      discount_type: saved.discount_type, discount_value: saved.discount_value.toFixed(2), patient_amount: '5.00', reason: 'Correction' });

    await prisma.careEpisode.update({ where: { id: episode.id }, data: { revision: { increment: 1 } } });
    const stale = await request(app).post(`/api/v1/invoice-discount-requests/${id}/approve`).set(bearer(ctx.accountant.token)).send({});
    expect(stale.status).toBe(409);
    expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(0);
    await prisma.careEpisode.update({ where: { id: episode.id }, data: { revision: episode.revision } });

    const decided = await request(app).post(`/api/v1/invoice-discount-requests/${id}/approve`).set(bearer(ctx.accountant.token)).send({});
    expect(decided.status).toBe(200);
    expect((await prisma.invoiceDiscountRequest.findUniqueOrThrow({ where: { id } })).status).toBe('approved');
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: saved.care_financial_request_id! } }))
      .toMatchObject({ status: 'executed', decided_by_id: ctx.accountant.id, execution_reference: saved.settlement_id });
    expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(1);

    const expiring = await request(app).post(`/api/v1/invoices/${invoiceId}/settlements`).set(bearer(ctx.doctor.token))
      .set('Idempotency-Key', 'strict-discount-expiry')
      .send({ source: { kind: 'post_payment_discount', amount: '1.00', reason: 'Expiry test' }, disposition: { kind: 'retain' } });
    expect(expiring.status).toBe(201);
    const expiringId = expiring.body.data.discount_request.id as string;
    await prisma.invoiceDiscountRequest.update({ where: { id: expiringId }, data: { expires_at: new Date(Date.now() - 1000) } });
    const expiredApproval = await request(app).post(`/api/v1/invoice-discount-requests/${expiringId}/approve`).set(bearer(ctx.accountant.token)).send({});
    expect(expiredApproval.status).toBe(409);
    const expired = await request(app).get('/api/v1/invoice-discount-requests/mine?status=expired').set(bearer(ctx.doctor.token));
    expect(expired.status).toBe(200);
    expect(expired.body.data.items.some((row: { id: string; status: string }) => row.id === expiringId && row.status === 'expired')).toBe(true);
    expect((await prisma.invoiceDiscountRequest.findUniqueOrThrow({ where: { id: expiringId } })).status).toBe('expired');
    const expiredLegacy = await prisma.invoiceDiscountRequest.findUniqueOrThrow({ where: { id: expiringId } });
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: expiredLegacy.care_financial_request_id! } }))
      .toMatchObject({ status: 'expired' });
    expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(1);

    const rejecting = await request(app).post(`/api/v1/invoices/${invoiceId}/settlements`).set(bearer(ctx.doctor.token))
      .set('Idempotency-Key', 'strict-discount-rejection')
      .send({ source: { kind: 'post_payment_discount', amount: '1.00', reason: 'Reject test' }, disposition: { kind: 'retain' } });
    expect(rejecting.status).toBe(201);
    const rejectedId = rejecting.body.data.discount_request.id as string;
    const rejectedLegacy = await prisma.invoiceDiscountRequest.findUniqueOrThrow({ where: { id: rejectedId } });
    const rejected = await request(app).post(`/api/v1/invoice-discount-requests/${rejectedId}/decline`).set(bearer(ctx.accountant.token))
      .send({ reason: 'Not eligible' });
    expect(rejected.status).toBe(200);
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: rejectedLegacy.care_financial_request_id! } }))
      .toMatchObject({ status: 'rejected', decided_by_id: ctx.accountant.id, decision_reason: 'Not eligible' });

    const invalidating = await request(app).post(`/api/v1/invoices/${invoiceId}/settlements`).set(bearer(ctx.doctor.token))
      .set('Idempotency-Key', 'strict-discount-invalidation')
      .send({ source: { kind: 'post_payment_discount', amount: '1.00', reason: 'Handover test' }, disposition: { kind: 'retain' } });
    expect(invalidating.status).toBe(201);
    const invalidatingId = invalidating.body.data.discount_request.id as string;
    await prisma.$transaction((tx) => invalidatePendingForEncounter(tx, visit.id));
    expect((await prisma.invoiceDiscountRequest.findUniqueOrThrow({ where: { id: invalidatingId } })).status).toBe('invalidated');
    const invalidatedLegacy = await prisma.invoiceDiscountRequest.findUniqueOrThrow({ where: { id: invalidatingId } });
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: invalidatedLegacy.care_financial_request_id! } }))
      .toMatchObject({ status: 'invalidated' });
    const invalidatedApproval = await request(app).post(`/api/v1/invoice-discount-requests/${invalidatingId}/approve`).set(bearer(ctx.accountant.token)).send({});
    expect(invalidatedApproval.status).toBe(409);
    expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(1);
  });

  it('queues an exact episode refund for independent approval and records the actual disburser', async () => {
    const grants = await prisma.permission.findMany({
      where: { OR: [
        { resource: 'payments', action: 'refund' },
        { resource: 'care_episodes', action: 'financial_request' },
        { resource: 'care_episodes', action: 'financial_decide' },
      ] },
    });
    for (const permission of grants) {
      for (const roleId of [ctx.roles.doctor, ctx.roles.accountant]) {
        await prisma.rolePermission.upsert({
          where: { role_id_permission_id: { role_id: roleId, permission_id: permission.id } },
          update: { scope: 'all' },
          create: { organization_id: ctx.organizationId, role_id: roleId, permission_id: permission.id, scope: 'all' },
        });
      }
    }
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-STRICT-REFUND', first_name: 'Strict', last_name: 'Refund', phone: '+966500008879' },
    });
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Correction' });
    const procedure = await request(app).post(`/api/v1/encounters/${visit.id}/procedures`).set(bearer(ctx.doctor.token))
      .send({ name: 'Examination', unit_price: '100.00' });
    expect(procedure.status).toBe(201);
    const completed = await request(app).post(`/api/v1/encounters/${visit.id}/complete`).set(bearer(ctx.doctor.token)).send({});
    expect(completed.status).toBe(200);
    const invoiceId = completed.body.data.invoice_id as string;
    expect((await request(app).post(`/api/v1/invoices/${invoiceId}/issue`).set(bearer(ctx.accountant.token)).send({})).status).toBe(200);
    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    const paid = await request(app).post(`/api/v1/invoices/${invoiceId}/payments`).set(bearer(ctx.accountant.token))
      .send({ amount: invoice.patient_balance.toString(), payment_method: 'cash' });
    expect(paid.status).toBe(201);

    const input = { amount: '10.00', reason: 'Duplicate receipt entered', refund_kind: 'payment_error', idempotency_key: 'strict-refund-001' };
    const submitted = await request(app).post(`/api/v1/payments/${paid.body.data.id}/refund`).set(bearer(ctx.doctor.token)).send(input);
    expect(submitted.status).toBe(201);
    expect(submitted.body.data.approval_request).toMatchObject({ request_type: 'refund', status: 'pending', amount: '10.000' });
    const duplicate = await request(app).post(`/api/v1/payments/${paid.body.data.id}/refund`).set(bearer(ctx.doctor.token)).send(input);
    expect(duplicate.status).toBe(201);
    expect(duplicate.body.data.approval_request).toMatchObject({ id: submitted.body.data.approval_request.id, replayed: true });
    expect(await prisma.payment.count({ where: { refund_of_payment_id: paid.body.data.id } })).toBe(0);

    const requestId = submitted.body.data.approval_request.id as string;
    const financial = await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: requestId } });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    expect(financial).toMatchObject({ request_type: 'refund', status: 'pending', requester_id: ctx.doctor.id, expected_episode_revision: episode.revision });
    expect(financial.payload_hash).toBe(payloadHash(financial.payload));
    expect(financial.payload).toMatchObject({ payment_id: paid.body.data.id, invoice_id: invoiceId, amount: '10.000', reason: input.reason, refund_kind: 'payment_error' });
    const selfApproval = await request(app).post(`/api/v1/payments/refund-requests/${requestId}/approve`).set(bearer(ctx.doctor.token)).send({});
    expect(selfApproval.status).toBe(403);

    const approved = await request(app).post(`/api/v1/payments/refund-requests/${requestId}/approve`).set(bearer(ctx.accountant.token)).send({});
    expect(approved.status).toBe(201);
    expect(approved.body.data.approval_request).toMatchObject({ id: requestId, status: 'executed' });
    const refund = await prisma.payment.findFirstOrThrow({ where: { refund_of_payment_id: paid.body.data.id, kind: 'refund' } });
    expect(refund.amount.toString()).toBe('10');
    expect(refund).toMatchObject({ received_by: ctx.accountant.id, refund_kind: 'payment_error' });
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: requestId } }))
      .toMatchObject({ status: 'executed', decided_by_id: ctx.accountant.id, execution_reference: refund.id });
  });
});
