jest.mock('../../src/config/env', () => ({
  ...jest.requireActual('../../src/config/env'),
  CARE_EPISODE_POLICY_MODE: 'strict',
}));

import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { invalidatePendingForEncounter } from '../../src/modules/care-episode/care-episode.lifecycle';
import { createAppointment, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';
import { payloadHash } from '../../src/modules/care-episode/care-financial-request.repository';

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
  throw new Error(`Expected ${expected} episode lock waiter(s) before timeout`);
};

describe('care episode procedure return approval policy', () => {
  let ctx: CycleContext;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
  }, 60_000);
  afterAll(disconnectDb);

  const assignDeskCashier = async (encounterId: string) => {
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: encounterId } });
    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: ctx.receptionist.id } });
    const paymentGrant = await prisma.permission.findFirstOrThrow({ where: { resource: 'payments', action: 'create' } });
    await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.receptionist, permission_id: paymentGrant.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.receptionist, permission_id: paymentGrant.id, scope: 'all' },
    });
  };

  it('restricts direct visit invoice collection to the currently assigned receptionist', async () => {
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-STRICT-COLLECTION', first_name: 'Strict', last_name: 'Collection', phone: '+966500008879' },
    });
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Collection responsibility' });
    const invoiceSendGrant = await prisma.permission.findFirstOrThrow({ where: { resource: 'invoices', action: 'send' } });
    await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.accountant, permission_id: invoiceSendGrant.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.accountant, permission_id: invoiceSendGrant.id, scope: 'all' },
    });
    const outsiderSendBill = await request(app).post(`/api/v1/encounters/${visit.id}/bill`).set(bearer(ctx.accountant.token))
      .send({ bill_as: 'coverage' });
    expect(outsiderSendBill.status).toBe(403);
    expect(await prisma.invoice.count({ where: { encounter_id: visit.id } })).toBe(0);
    const procedure = await request(app).post(`/api/v1/encounters/${visit.id}/procedures`).set(bearer(ctx.doctor.token))
      .send({ name: 'Cleaning', unit_price: '100.00' });
    expect(procedure.status).toBe(201);
    const completed = await request(app).post(`/api/v1/encounters/${visit.id}/complete`).set(bearer(ctx.doctor.token)).send({});
    expect(completed.status).toBe(200);
    const invoiceId = completed.body.data.invoice_id as string;
    await assignDeskCashier(visit.id);
    const invoiceCreateGrant = await prisma.permission.findFirstOrThrow({ where: { resource: 'invoices', action: 'create' } });
    await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.accountant, permission_id: invoiceCreateGrant.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.accountant, permission_id: invoiceCreateGrant.id, scope: 'all' },
    });
    const outsiderDraftEdit = await putFresh(app, `/api/v1/invoices/${invoiceId}`, ctx.accountant.token, { notes: 'unauthorized' });
    expect(outsiderDraftEdit.status).toBe(403);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } })).notes).not.toBe('unauthorized');
    const assignedDraftEdit = await putFresh(app, `/api/v1/invoices/${invoiceId}`, ctx.receptionist.token, { notes: 'authorized team edit' });
    expect(assignedDraftEdit.status).toBe(200);
    expect(assignedDraftEdit.body.data.notes).toBe('authorized team edit');
    const teamItem = await request(app).post(`/api/v1/invoices/${invoiceId}/items`).set(bearer(ctx.receptionist.token))
      .send({ description: 'Mouthwash', unit_price: '5.00' });
    expect(teamItem.status).toBe(201);
    const outsiderItemEdit = await request(app).put(`/api/v1/invoice-items/${teamItem.body.data.id}`).set(bearer(ctx.accountant.token))
      .send({ unit_price: '7.00' });
    expect(outsiderItemEdit.status).toBe(403);
    expect((await prisma.invoiceItem.findUniqueOrThrow({ where: { id: teamItem.body.data.id } })).unit_price.toString()).toBe('5');
    const outsiderItemDelete = await request(app).delete(`/api/v1/invoice-items/${teamItem.body.data.id}`).set(bearer(ctx.accountant.token));
    expect(outsiderItemDelete.status).toBe(403);
    expect(await prisma.invoiceItem.findUnique({ where: { id: teamItem.body.data.id } })).not.toBeNull();
    expect((await request(app).post(`/api/v1/invoices/${invoiceId}/issue`).set(bearer(ctx.accountant.token)).send({})).status).toBe(403);
    const outsiderCancel = await request(app).post(`/api/v1/invoices/${invoiceId}/cancel`).set(bearer(ctx.accountant.token))
      .send({ reason: 'Not assigned to this visit' });
    expect(outsiderCancel.status).toBe(403);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } })).status).toBe('draft');
    expect((await request(app).post(`/api/v1/invoices/${invoiceId}/issue`).set(bearer(ctx.receptionist.token)).send({})).status).toBe(200);

    // The legacy alias composes credit + manual reissue. Strict episode billing must stop it before either side effect.
    const directCreditAndReissue = await request(app).post(`/api/v1/invoices/${invoiceId}/credit-and-reissue`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Correct this visit invoice' });
    expect(directCreditAndReissue.status).toBe(409);
    expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(0);
    expect(await prisma.invoice.count({ where: { patient_id: patient.id } })).toBe(1);

    const paymentGrant = await prisma.permission.findFirstOrThrow({ where: { resource: 'payments', action: 'create' } });
    for (const roleId of [ctx.roles.receptionist, ctx.roles.accountant]) {
      await prisma.rolePermission.upsert({
        where: { role_id_permission_id: { role_id: roleId, permission_id: paymentGrant.id } },
        update: { scope: 'all' },
        create: { organization_id: ctx.organizationId, role_id: roleId, permission_id: paymentGrant.id, scope: 'all' },
      });
    }

    const outsider = await request(app).post(`/api/v1/invoices/${invoiceId}/payments`).set(bearer(ctx.accountant.token))
      .send({ amount: '10.00', payment_method: 'cash' });
    expect(outsider.status).toBe(409);
    expect(await prisma.payment.count({ where: { invoice_id: invoiceId } })).toBe(0);

    const assigned = await request(app).post(`/api/v1/invoices/${invoiceId}/payments`).set(bearer(ctx.receptionist.token))
      .send({ amount: '10.00', payment_method: 'cash' });
    expect(assigned.status).toBe(201);
    expect(assigned.body.data.received_by).toBe(ctx.receptionist.id);
    expect(await prisma.payment.count({ where: { invoice_id: invoiceId } })).toBe(1);

    const original = await prisma.user.findUniqueOrThrow({ where: { id: ctx.doctor.id }, select: { new_consultation_fee: true } });
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200 } });
    try {
      const checkInPatient = await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: 'P-STRICT-CHECKIN', first_name: 'Strict', last_name: 'Checkin', phone: '+966500008878' },
      });
      const appointment = await createAppointment(ctx, { patientId: checkInPatient.id });
      await prisma.careEpisode.create({
        data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: checkInPatient.id, appointment_id: appointment.id,
          responsible_provider_id: ctx.doctor.id, booked_provider_id: ctx.doctor.id, responsible_receptionist_id: ctx.receptionist.id,
          financial_provider_id: ctx.doctor.id, financial_attribution_source: 'appointment_provider' },
      });
      const outsiderCheckInInvoice = await request(app).post(`/api/v1/appointments/${appointment.id}/invoice`).set(bearer(ctx.accountant.token)).send({});
      expect(outsiderCheckInInvoice.status).toBe(403);
      expect(await prisma.invoice.count({ where: { appointment_id: appointment.id } })).toBe(0);
      const assignedCheckInInvoice = await request(app).post(`/api/v1/appointments/${appointment.id}/invoice`).set(bearer(ctx.receptionist.token)).send({});
      expect(assignedCheckInInvoice.status).toBe(201);
      expect(await prisma.invoice.count({ where: { appointment_id: appointment.id } })).toBe(1);
    } finally {
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: original });
    }

    const advance = await request(app).post(`/api/v1/payments/advances/${patient.id}`).set(bearer(ctx.receptionist.token))
      .set('Idempotency-Key', 'strict-advance-receipt-001')
      .send({ amount: '20.00', payment_method: 'cash' });
    expect(advance.status).toBe(201);
    const applyAdvance = (token: string, key: string) => request(app).post(`/api/v1/payments/advances/${advance.body.data.id}/applications`)
      .set(bearer(token)).set('Idempotency-Key', key).send({ invoice_id: invoiceId, amount: '10.00' });
    const deniedAdvance = await applyAdvance(ctx.accountant.token, 'strict-advance-outsider-001');
    expect(deniedAdvance.status).toBe(409);
    expect(await prisma.patientAdvanceApplication.count({ where: { advance_id: advance.body.data.id } })).toBe(0);
    const appliedAdvance = await applyAdvance(ctx.receptionist.token, 'strict-advance-assigned-001');
    expect(appliedAdvance.status).toBe(201);
    expect(await prisma.patientAdvanceApplication.count({ where: { advance_id: advance.body.data.id } })).toBe(1);
  }, 60_000);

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
    await assignDeskCashier(visit.id);
    expect((await request(app).post(`/api/v1/invoices/${invoiceId}/issue`).set(bearer(ctx.receptionist.token)).send({})).status).toBe(200);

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

    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: ctx.accountant.id } });
    const teamApproval = await request(app).post(`/api/v1/return-requests/${persisted.id}/approve`).set(bearer(ctx.accountant.token)).send({});
    expect(teamApproval.status).toBe(403);
    const teamDecline = await request(app).post(`/api/v1/return-requests/${persisted.id}/decline`).set(bearer(ctx.accountant.token))
      .send({ reason: 'Assigned to the visit' });
    expect(teamDecline.status).toBe(403);
    expect((await prisma.procedureReturnRequest.findUniqueOrThrow({ where: { id: persisted.id } })).status).toBe('requested');
    expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(0);
    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: null } });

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

  it('rechecks the return requester grant after approval waits for the episode lock', async () => {
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-STRICT-RETURN-REVOKE', first_name: 'Strict', last_name: 'Return Revoke', phone: '+966500008876' },
    });
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Return approval grant race' });
    const procedure = await request(app).post(`/api/v1/encounters/${visit.id}/procedures`).set(bearer(ctx.doctor.token))
      .send({ name: 'Restoration', unit_price: '100.00' });
    expect(procedure.status).toBe(201);
    const completed = await request(app).post(`/api/v1/encounters/${visit.id}/complete`).set(bearer(ctx.doctor.token)).send({});
    expect(completed.status).toBe(200);
    const invoiceId = completed.body.data.invoice_id as string;
    await assignDeskCashier(visit.id);
    expect((await request(app).post(`/api/v1/invoices/${invoiceId}/issue`).set(bearer(ctx.receptionist.token)).send({})).status).toBe(200);

    const requesterGrants = await prisma.permission.findMany({ where: { OR: [
      { resource: 'invoices', action: 'request_return' },
      { resource: 'encounters', action: 'update' },
      { resource: 'care_episodes', action: 'financial_request' },
    ] } });
    for (const permission of requesterGrants) {
      await prisma.rolePermission.upsert({
        where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: permission.id } },
        update: { scope: 'all' },
        create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: permission.id, scope: 'all' },
      });
    }
    const submitted = await request(app).post(`/api/v1/procedures/${procedure.body.data.id}/return-requests`)
      .set(bearer(ctx.doctor.token)).send({ reason: 'Correct the billed procedure', kind: 'whole' });
    expect(submitted.status).toBe(201);
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    const returnRequest = await prisma.procedureReturnRequest.findUniqueOrThrow({ where: { id: submitted.body.data.id } });
    const financialRequestId = returnRequest.care_financial_request_id!;

    // Strict episode requests are requester-owned: the legacy Owner override must not withdraw them.
    await request(app).post(`/api/v1/return-requests/${returnRequest.id}/withdraw`).set(bearer(ctx.ownerToken)).send({}).expect(403);
    expect(await prisma.procedureReturnRequest.findUniqueOrThrow({ where: { id: returnRequest.id } })).toMatchObject({ status: 'requested' });
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: financialRequestId } })).toMatchObject({ status: 'pending' });

    const locked = deferred();
    const release = deferred();
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
    }, { timeout: 60_000 });
    await locked.promise;
    let approval: Promise<any> | undefined;
    try {
      approval = request(app).post(`/api/v1/return-requests/${returnRequest.id}/approve`).set(bearer(ctx.accountant.token))
        .send({}).then((response) => response);
      await waitForEpisodeLockWaiters(1);
      const financialRequestGrant = requesterGrants.find((grant) => grant.resource === 'care_episodes' && grant.action === 'financial_request');
      if (!financialRequestGrant) throw new Error('Expected the requester financial approval grant fixture');
      await prisma.rolePermission.delete({ where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: financialRequestGrant.id } } });

      release.resolve();
      await holder;
      const decided = await approval;
      expect(decided.status).toBe(409);
      await request(app).post(`/api/v1/return-requests/${returnRequest.id}/withdraw`).set(bearer(ctx.doctor.token)).send({}).expect(403);
      expect(await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } }))
        .toMatchObject({ responsible_provider_id: ctx.doctor.id, revision: episode.revision });
      expect(await prisma.procedureReturnRequest.findUniqueOrThrow({ where: { id: returnRequest.id } })).toMatchObject({ status: 'requested' });
      expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: financialRequestId } })).toMatchObject({ status: 'pending' });
      expect((await prisma.procedure.findUniqueOrThrow({ where: { id: procedure.body.data.id } })).status).toBe('completed');
      expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(0);
      expect(await prisma.payment.count({ where: { invoice_id: invoiceId } })).toBe(0);
    } finally {
      release.resolve();
      await holder.catch(() => undefined);
      if (approval) await approval.catch(() => undefined);
      const financialRequestGrant = requesterGrants.find((grant) => grant.resource === 'care_episodes' && grant.action === 'financial_request');
      if (financialRequestGrant) await prisma.rolePermission.upsert({
        where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: financialRequestGrant.id } },
        update: { scope: 'all' },
        create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: financialRequestGrant.id, scope: 'all' },
      });
    }
    await request(app).post(`/api/v1/return-requests/${returnRequest.id}/withdraw`).set(bearer(ctx.doctor.token)).send({}).expect(200);
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: financialRequestId } })).toMatchObject({ status: 'withdrawn' });
  }, 45_000);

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
    await assignDeskCashier(visit.id);
    expect((await request(app).post(`/api/v1/invoices/${invoiceId}/issue`).set(bearer(ctx.receptionist.token)).send({})).status).toBe(200);
    const issued = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    expect((await request(app).post(`/api/v1/invoices/${invoiceId}/payments`).set(bearer(ctx.receptionist.token))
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
    await request(app).post(`/api/v1/invoice-discount-requests/${id}/withdraw`).set(bearer(ctx.doctor.token)).send({}).expect(409);
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: financialRequest.id } })).toMatchObject({ status: 'pending' });
    expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(0);
    await prisma.careEpisode.update({ where: { id: episode.id }, data: { revision: episode.revision } });

    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: ctx.accountant.id } });
    const teamApproval = await request(app).post(`/api/v1/invoice-discount-requests/${id}/approve`).set(bearer(ctx.accountant.token)).send({});
    expect(teamApproval.status).toBe(403);
    expect((await prisma.invoiceDiscountRequest.findUniqueOrThrow({ where: { id } })).status).toBe('requested');
    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: ctx.receptionist.id } });

    const approvalLocked = deferred();
    const releaseApproval = deferred();
    const approvalHolder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      approvalLocked.resolve();
      await releaseApproval.promise;
    }, { timeout: 60_000 });
    await approvalLocked.promise;
    const queuedApproval = request(app).post(`/api/v1/invoice-discount-requests/${id}/approve`)
      .set(bearer(ctx.accountant.token)).send({}).then((response) => response);
    try {
      await waitForEpisodeLockWaiters(1);
      await prisma.user.update({ where: { id: ctx.accountant.id }, data: { status: 'inactive' } });
      releaseApproval.resolve();
      await approvalHolder;
      expect((await queuedApproval).status).toBe(403);
      expect(await prisma.invoiceDiscountRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'requested', decided_by: null });
      expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: saved.care_financial_request_id! } })).toMatchObject({ status: 'pending' });
      expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(0);
    } finally {
      releaseApproval.resolve();
      await approvalHolder.catch(() => undefined);
      await queuedApproval.catch(() => undefined);
      await prisma.user.update({ where: { id: ctx.accountant.id }, data: { status: 'active' } });
    }

    const decisionPermission = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'care_episodes', action: 'financial_decide' } } });
    const grantLocked = deferred();
    const releaseGrant = deferred();
    const grantHolder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      grantLocked.resolve();
      await releaseGrant.promise;
    }, { timeout: 60_000 });
    await grantLocked.promise;
    const queuedWithoutGrant = request(app).post(`/api/v1/invoice-discount-requests/${id}/approve`)
      .set(bearer(ctx.accountant.token)).send({}).then((response) => response);
    try {
      await waitForEpisodeLockWaiters(1);
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM roles WHERE id = ${ctx.roles.accountant}::uuid FOR UPDATE`;
        await tx.rolePermission.delete({ where: { role_id_permission_id: { role_id: ctx.roles.accountant, permission_id: decisionPermission.id } } });
      });
      releaseGrant.resolve();
      await grantHolder;
      expect((await queuedWithoutGrant).status).toBe(403);
      expect(await prisma.invoiceDiscountRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'requested', decided_by: null });
      expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: saved.care_financial_request_id! } })).toMatchObject({ status: 'pending' });
      expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(0);
    } finally {
      releaseGrant.resolve();
      await grantHolder.catch(() => undefined);
      await queuedWithoutGrant.catch(() => undefined);
      await prisma.rolePermission.upsert({
        where: { role_id_permission_id: { role_id: ctx.roles.accountant, permission_id: decisionPermission.id } },
        update: { scope: 'all' },
        create: { organization_id: ctx.organizationId, role_id: ctx.roles.accountant, permission_id: decisionPermission.id, scope: 'all' },
      });
    }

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
    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: ctx.accountant.id } });
    const teamDecline = await request(app).post(`/api/v1/invoice-discount-requests/${rejectedId}/decline`).set(bearer(ctx.accountant.token))
      .send({ reason: 'Team cannot decide' });
    expect(teamDecline.status).toBe(403);
    expect((await prisma.invoiceDiscountRequest.findUniqueOrThrow({ where: { id: rejectedId } })).status).toBe('requested');
    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: ctx.receptionist.id } });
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

    const withdrawable = await request(app).post(`/api/v1/invoices/${invoiceId}/settlements`).set(bearer(ctx.doctor.token))
      .set('Idempotency-Key', 'strict-discount-withdrawal')
      .send({ source: { kind: 'post_payment_discount', amount: '1.00', reason: 'Requester withdrawal test' }, disposition: { kind: 'retain' } });
    expect(withdrawable.status).toBe(201);
    const withdrawableId = withdrawable.body.data.discount_request.id as string;
    const withdrawableLegacy = await prisma.invoiceDiscountRequest.findUniqueOrThrow({ where: { id: withdrawableId } });
    const ownerWithdrawal = await request(app).post(`/api/v1/invoice-discount-requests/${withdrawableId}/withdraw`)
      .set(bearer(ctx.ownerToken)).send({});
    expect(ownerWithdrawal.status).toBe(404);
    expect(await prisma.invoiceDiscountRequest.findUniqueOrThrow({ where: { id: withdrawableId } })).toMatchObject({ status: 'requested' });
    const requesterWithdrawal = await request(app).post(`/api/v1/invoice-discount-requests/${withdrawableId}/withdraw`)
      .set(bearer(ctx.doctor.token)).send({});
    expect(requesterWithdrawal.status).toBe(200);
    expect(requesterWithdrawal.body.data.status).toBe('withdrawn');
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: withdrawableLegacy.care_financial_request_id! } }))
      .toMatchObject({ status: 'withdrawn', requester_id: ctx.doctor.id });
    expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(1);
  }, 60_000);

  it('queues an exact episode refund for independent approval and records the actual disburser', async () => {
    const grants = await prisma.permission.findMany({
      where: { OR: [
        { resource: 'payments', action: 'refund' },
        { resource: 'care_episodes', action: 'financial_request' },
        { resource: 'care_episodes', action: 'financial_decide' },
      ] },
    });
    for (const permission of grants) {
      for (const roleId of [ctx.roles.doctor, ctx.roles.accountant, ctx.roles.receptionist]) {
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
    await assignDeskCashier(visit.id);
    expect((await request(app).post(`/api/v1/invoices/${invoiceId}/issue`).set(bearer(ctx.receptionist.token)).send({})).status).toBe(200);
    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    const paid = await request(app).post(`/api/v1/invoices/${invoiceId}/payments`).set(bearer(ctx.receptionist.token))
      .send({ amount: invoice.patient_balance.toString(), payment_method: 'cash' });
    expect(paid.status).toBe(201);

    const input = { amount: '10.00', reason: 'Duplicate receipt entered', refund_kind: 'payment_error', idempotency_key: 'strict-refund-001' };
    const toWithdraw = await request(app).post(`/api/v1/payments/${paid.body.data.id}/refund`).set(bearer(ctx.doctor.token))
      .send({ ...input, idempotency_key: 'strict-refund-withdraw' }).expect(201);
    const withdrawId = toWithdraw.body.data.approval_request.id;
    const withdrawUrl = `/api/v1/payments/refund-requests/${withdrawId}/withdraw`;
    await request(app).post(withdrawUrl).set(bearer(ctx.receptionist.token)).send({}).expect(404);
    await request(app).post(withdrawUrl).set(bearer(ctx.doctor.token)).send({}).expect(200);
    await request(app).post(`/api/v1/payments/refund-requests/${withdrawId}/approve`).set(bearer(ctx.accountant.token)).send({}).expect(409);
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: withdrawId } })).toMatchObject({ status: 'withdrawn' });
    expect(await prisma.payment.count({ where: { refund_of_payment_id: paid.body.data.id } })).toBe(0);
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

    const restrictedBranch = await prisma.branch.create({ data: {
      organization_id: ctx.organizationId, name: 'Restricted refund branch', code: 'REFUND-OTHER', is_main: false,
    } });
    const restrictedPatient = await prisma.patient.create({ data: {
      branch_id: restrictedBranch.id, patient_number: 'P-STRICT-REFUND-OTHER', first_name: 'Other', last_name: 'Refund', phone: '+966500008880',
    } });
    const restrictedEncounter = await prisma.encounter.create({ data: {
      organization_id: ctx.organizationId, branch_id: restrictedBranch.id, patient_id: restrictedPatient.id,
      provider_id: ctx.doctor.id, created_by: ctx.doctor.id, encounter_number: `E-REFUND-OTHER-${Date.now()}`, encounter_date: new Date(),
    } });
    const restrictedEpisode = await prisma.careEpisode.create({ data: {
      organization_id: ctx.organizationId, branch_id: restrictedBranch.id, patient_id: restrictedPatient.id,
      encounter_id: restrictedEncounter.id, responsible_provider_id: ctx.doctor.id, booked_provider_id: ctx.doctor.id,
    } });
    const restrictedInvoice = await prisma.invoice.create({ data: {
      organization_id: ctx.organizationId, branch_id: restrictedBranch.id, patient_id: restrictedPatient.id,
      encounter_id: restrictedEncounter.id, invoice_number: `INV-RF-${Date.now()}`, invoice_date: new Date(), status: 'issued',
      file_type: 'cash', created_by: ctx.doctor.id, subtotal: '100.000', total: '100.000', patient_total: '100.000',
      patient_balance: '100.000', balance: '100.000', patient_paid: '100.000', paid_amount: '100.000',
    } });
    const restrictedPayment = await prisma.payment.create({ data: {
      organization_id: ctx.organizationId, invoice_id: restrictedInvoice.id, patient_id: restrictedPatient.id,
      payment_number: `PAY-RF-${Date.now()}`, amount: '100.000', payment_method: 'cash', payment_date: new Date(), received_by: ctx.receptionist.id,
    } });
    const restrictedPayload = {
      payment_id: restrictedPayment.id, invoice_id: restrictedInvoice.id, amount: '10.000',
      reason: 'Restricted branch refund', refund_kind: 'payment_error',
    };
    const restrictedRequest = await prisma.careFinancialRequest.create({ data: {
      organization_id: ctx.organizationId, branch_id: restrictedBranch.id, episode_id: restrictedEpisode.id,
      invoice_id: restrictedInvoice.id, request_type: 'refund', status: 'pending', payload: restrictedPayload,
      payload_hash: payloadHash(restrictedPayload), requester_id: ctx.doctor.id,
      requester_grants: [
        { resource: 'payments', action: 'refund' }, { resource: 'care_episodes', action: 'financial_request' },
      ], expected_episode_revision: restrictedEpisode.revision, idempotency_key: 'strict-other-branch-refund',
      reason: restrictedPayload.reason, expires_at: new Date(Date.now() + 60_000),
    } });
    const refundQueue = await request(app).get('/api/v1/payments/refund-requests').set(bearer(ctx.receptionist.token));
    expect(refundQueue.status).toBe(200);
    expect(refundQueue.body.data.map((item: { id: string }) => item.id)).toEqual([requestId]);
    const myRefunds = await request(app).get('/api/v1/payments/refund-requests/mine').set(bearer(ctx.doctor.token));
    expect(myRefunds.status).toBe(200);
    expect(myRefunds.body.data.map((item: { id: string }) => item.id)).toContain(requestId);
    expect(myRefunds.body.data.map((item: { id: string }) => item.id)).not.toContain(restrictedRequest.id);
    const crossBranchApproval = await request(app).post(`/api/v1/payments/refund-requests/${restrictedRequest.id}/approve`)
      .set(bearer(ctx.receptionist.token)).send({});
    expect(crossBranchApproval.status).toBe(404);
    const crossBranchDecline = await request(app).post(`/api/v1/payments/refund-requests/${restrictedRequest.id}/decline`)
      .set(bearer(ctx.receptionist.token)).send({ reason: 'Outside assigned branch' });
    expect(crossBranchDecline.status).toBe(404);
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: restrictedRequest.id } })).toMatchObject({ status: 'pending' });

    const selfApproval = await request(app).post(`/api/v1/payments/refund-requests/${requestId}/approve`).set(bearer(ctx.doctor.token)).send({});
    expect(selfApproval.status).toBe(403);

    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: ctx.accountant.id } });
    const teamApproval = await request(app).post(`/api/v1/payments/refund-requests/${requestId}/approve`).set(bearer(ctx.accountant.token)).send({});
    expect(teamApproval.status).toBe(403);
    expect(await prisma.payment.count({ where: { refund_of_payment_id: paid.body.data.id } })).toBe(0);
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: requestId } })).toMatchObject({ status: 'pending' });
    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: ctx.receptionist.id } });

    await request(app).post(`/api/v1/payments/refund-requests/${restrictedRequest.id}/withdraw`)
      .set(bearer(ctx.doctor.token)).send({}).expect(404);
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { branch_id: restrictedBranch.id } });
    try {
      await request(app).post(`/api/v1/payments/refund-requests/${requestId}/approve`)
        .set(bearer(ctx.accountant.token)).send({}).expect(409);
      expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: requestId } })).toMatchObject({ status: 'pending' });
      expect(await prisma.payment.count({ where: { refund_of_payment_id: paid.body.data.id } })).toBe(0);
    } finally {
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { branch_id: ctx.branchId } });
    }
    const refundGrant = grants.find((grant) => grant.resource === 'payments' && grant.action === 'refund')!;
    const branchLocked = deferred();
    // Accountants have all-branch access by default. Revoke it with the branch move.
    const allBranches = await prisma.rolePermission.findFirstOrThrow({
      where: { role_id: ctx.roles.accountant, permission: { resource: 'branches', action: 'access_all' } },
    });
    const releaseBranch = deferred();
    const branchHolder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      branchLocked.resolve();
      await releaseBranch.promise;
      await tx.rolePermission.delete({ where: { role_id_permission_id: {
        role_id: allBranches.role_id, permission_id: allBranches.permission_id,
      } } });
      await tx.user.update({ where: { id: ctx.accountant.id }, data: { branch_id: restrictedBranch.id } });
    }, { timeout: 60_000 });
    await branchLocked.promise;
    const decisions = ['approve', 'decline'].map((action) => request(app)
      .post(`/api/v1/payments/refund-requests/${requestId}/${action}`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Branch access changed' }).then((response) => response.status));
    try {
      await waitForEpisodeLockWaiters(2);
      releaseBranch.resolve();
      await branchHolder;
      expect(await Promise.all(decisions)).toEqual([403, 403]);
      expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: requestId } })).toMatchObject({ status: 'pending' });
      expect(await prisma.payment.count({ where: { refund_of_payment_id: paid.body.data.id } })).toBe(0);
    } finally {
      releaseBranch.resolve();
      await Promise.allSettled([branchHolder, ...decisions]);
      await prisma.rolePermission.createMany({ data: [allBranches], skipDuplicates: true });
      await prisma.user.update({ where: { id: ctx.accountant.id }, data: { branch_id: ctx.branchId } });
    }
    const grantKey = { role_id: ctx.roles.doctor, permission_id: refundGrant.id };
    const withdrawalLocked = deferred();
    const releaseWithdrawal = deferred();
    const withdrawalHolder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      withdrawalLocked.resolve();
      await releaseWithdrawal.promise;
      await tx.rolePermission.delete({ where: { role_id_permission_id: grantKey } });
    }, { timeout: 60_000 });
    await withdrawalLocked.promise;
    const withdrawal = request(app).post(`/api/v1/payments/refund-requests/${requestId}/withdraw`)
      .set(bearer(ctx.doctor.token)).send({}).then((response) => response);
    try {
      await waitForEpisodeLockWaiters(1);
      releaseWithdrawal.resolve();
      await withdrawalHolder;
      expect((await withdrawal).status).toBe(403);
      expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: requestId } })).toMatchObject({ status: 'pending' });
      expect(await prisma.payment.count({ where: { refund_of_payment_id: paid.body.data.id } })).toBe(0);
    } finally {
      releaseWithdrawal.resolve();
      await Promise.allSettled([withdrawalHolder, withdrawal]);
      await prisma.rolePermission.upsert({
        where: { role_id_permission_id: grantKey }, update: { scope: 'all' },
        create: { ...grantKey, organization_id: ctx.organizationId, scope: 'all' },
      });
    }

    const approvalLocked = deferred();
    const releaseApproval = deferred();
    const approvalHolder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      approvalLocked.resolve();
      await releaseApproval.promise;
    }, { timeout: 60_000 });
    await approvalLocked.promise;
    const queuedApproval = request(app).post(`/api/v1/payments/refund-requests/${requestId}/approve`)
      .set(bearer(ctx.accountant.token)).send({}).then((response) => response);
    try {
      await waitForEpisodeLockWaiters(1);
      await prisma.user.update({ where: { id: ctx.accountant.id }, data: { status: 'inactive' } });
      releaseApproval.resolve();
      await approvalHolder;
      const revokedApproval = await queuedApproval;
      expect(revokedApproval.status).toBe(403);
      expect(await prisma.payment.count({ where: { refund_of_payment_id: paid.body.data.id } })).toBe(0);
      expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: requestId } })).toMatchObject({ status: 'pending' });
    } finally {
      releaseApproval.resolve();
      await approvalHolder.catch(() => undefined);
      await queuedApproval.catch(() => undefined);
      await prisma.user.update({ where: { id: ctx.accountant.id }, data: { status: 'active' } });
    }

    const requesterLocked = deferred();
    const releaseRequester = deferred();
    const requesterHolder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      requesterLocked.resolve();
      await releaseRequester.promise;
    }, { timeout: 60_000 });
    await requesterLocked.promise;
    const approvalAfterRequesterRevocation = request(app).post(`/api/v1/payments/refund-requests/${requestId}/approve`)
      .set(bearer(ctx.accountant.token)).send({}).then((response) => response);
    try {
      await waitForEpisodeLockWaiters(1);
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { status: 'inactive' } });
      releaseRequester.resolve();
      await requesterHolder;
      const staleApproval = await approvalAfterRequesterRevocation;
      expect(staleApproval.status).toBe(409);
      expect(await prisma.payment.count({ where: { refund_of_payment_id: paid.body.data.id } })).toBe(0);
      expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: requestId } })).toMatchObject({ status: 'pending' });
    } finally {
      releaseRequester.resolve();
      await requesterHolder.catch(() => undefined);
      await approvalAfterRequesterRevocation.catch(() => undefined);
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { status: 'active' } });
    }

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
