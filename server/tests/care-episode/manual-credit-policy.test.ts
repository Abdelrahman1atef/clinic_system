jest.mock('../../src/config/env', () => ({
  ...jest.requireActual('../../src/config/env'),
  CARE_EPISODE_POLICY_MODE: 'strict',
}));

import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { payloadHash } from '../../src/modules/care-episode/care-financial-request.repository';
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
    const linkedEpisode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    await prisma.careEpisode.update({ where: { id: linkedEpisode.id }, data: { responsible_receptionist_id: ctx.receptionist.id } });
    expect((await request(app).post(`/api/v1/invoices/${invoiceId}/issue`).set(bearer(ctx.receptionist.token)).send({})).status).toBe(200);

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

    const aliasSubmitted = await request(app).post(`/api/v1/invoices/${invoiceId}/credit-requests`).set(bearer(ctx.doctor.token))
      .set('Idempotency-Key', 'strict-credit-request-alias-01').send({
        reason: 'Correct a second overcharge', patient_amount: '5.00', insurer_amount: null,
      });
    expect(aliasSubmitted.status).toBe(201);
    expect(aliasSubmitted.body.data).toMatchObject({ invoice_id: invoiceId, request_type: 'manual_credit', status: 'pending' });
    const aliasId = aliasSubmitted.body.data.id as string;
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: aliasId } })).toMatchObject({
      requester_id: ctx.doctor.id, invoice_id: invoiceId, request_type: 'manual_credit', status: 'pending',
    });

    const declineSubmitted = await request(app).post(`/api/v1/invoices/${invoiceId}/credit-notes`).set(bearer(ctx.doctor.token))
      .set('Idempotency-Key', 'strict-credit-decline-01').send({ reason: 'Duplicate amount', patient_amount: '2.00', insurer_amount: null });
    expect(declineSubmitted.status).toBe(201);
    const declineId = declineSubmitted.body.data.id as string;
    const withdrawSubmitted = await request(app).post(`/api/v1/invoices/${invoiceId}/credit-notes`).set(bearer(ctx.doctor.token))
      .set('Idempotency-Key', 'strict-credit-withdraw-01').send({ reason: 'Wrong amount entered', patient_amount: '3.00', insurer_amount: null });
    expect(withdrawSubmitted.status).toBe(201);
    const withdrawId = withdrawSubmitted.body.data.id as string;
    const raceSubmitted = await request(app).post(`/api/v1/invoices/${invoiceId}/credit-notes`).set(bearer(ctx.doctor.token))
      .set('Idempotency-Key', 'strict-credit-approve-withdraw-race-01').send({ reason: 'Race correction', patient_amount: '1.00', insurer_amount: null });
    expect(raceSubmitted.status).toBe(201);
    const raceId = raceSubmitted.body.data.id as string;

    const decisionGrants = await prisma.permission.findMany({
      where: { OR: [{ resource: 'invoices', action: 'update' }, { resource: 'care_episodes', action: 'financial_decide' }] },
    });
    for (const permission of decisionGrants) await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: permission.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: permission.id, scope: 'all' },
    });

    const restrictedBranch = await prisma.branch.create({ data: {
      organization_id: ctx.organizationId, name: 'Restricted finance branch', code: 'FIN-OTHER', is_main: false,
    } });
    const restrictedPatient = await prisma.patient.create({ data: {
      branch_id: restrictedBranch.id, patient_number: 'P-STRICT-MANUAL-OTHER-BRANCH', first_name: 'Other', last_name: 'Branch', phone: '+966500008898',
    } });
    const restrictedEncounter = await prisma.encounter.create({ data: {
      organization_id: ctx.organizationId, branch_id: restrictedBranch.id, patient_id: restrictedPatient.id,
      provider_id: ctx.doctor.id, created_by: ctx.doctor.id, encounter_number: `E-OTHER-${Date.now()}`, encounter_date: new Date(),
    } });
    const restrictedEpisode = await prisma.careEpisode.create({ data: {
      organization_id: ctx.organizationId, branch_id: restrictedBranch.id, patient_id: restrictedPatient.id,
      encounter_id: restrictedEncounter.id, responsible_provider_id: ctx.doctor.id, booked_provider_id: ctx.doctor.id,
    } });
    const restrictedPayload = { patient_amount: '1.00', insurer_amount: null, reason: 'Other branch request' };
    const restrictedRequest = await prisma.careFinancialRequest.create({ data: {
      organization_id: ctx.organizationId, branch_id: restrictedBranch.id, episode_id: restrictedEpisode.id,
      request_type: 'manual_credit', status: 'pending', payload: restrictedPayload, payload_hash: payloadHash(restrictedPayload),
      requester_id: ctx.doctor.id, requester_grants: [], expected_episode_revision: restrictedEpisode.revision,
      idempotency_key: 'strict-other-branch-manual-credit', reason: 'Other branch request', expires_at: new Date(Date.now() + 60_000),
    } });

    // This doctor was explicitly granted the finance queue permissions above but remains branch-scoped.
    const decisionQueue = await request(app).get('/api/v1/invoice-credit-requests').set(bearer(ctx.doctor.token));
    expect(decisionQueue.status).toBe(200);
    expect(decisionQueue.body.data).toMatchObject({ total: 5, take: 25 });
    expect(decisionQueue.body.data.items.map((item: { id: string }) => item.id)).toEqual(expect.arrayContaining([id, aliasId, declineId, withdrawId, raceId]));
    expect(decisionQueue.body.data.items.map((item: { id: string }) => item.id).includes(restrictedRequest.id)).toBe(false);
    const myRequests = await request(app).get('/api/v1/invoice-credit-requests/mine').set(bearer(ctx.doctor.token));
    expect(myRequests.status).toBe(200);
    expect(myRequests.body.data.total).toBe(5);
    expect(myRequests.body.data.items.every((item: { requester_id: string }) => item.requester_id === ctx.doctor.id)).toBe(true);
    expect(myRequests.body.data.items.map((item: { id: string }) => item.id).includes(restrictedRequest.id)).toBe(false);
    const outOfBranchApprove = await request(app).post(`/api/v1/invoice-credit-requests/${restrictedRequest.id}/approve`)
      .set(bearer(ctx.doctor.token)).send({ reason: 'Attempt outside assigned branch' });
    expect(outOfBranchApprove.status).toBe(404);
    const outOfBranchDecline = await request(app).post(`/api/v1/invoice-credit-requests/${restrictedRequest.id}/decline`)
      .set(bearer(ctx.doctor.token)).send({ reason: 'Attempt outside assigned branch' });
    expect(outOfBranchDecline.status).toBe(404);
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: restrictedRequest.id } })).toMatchObject({ status: 'pending' });

    const [raceApproval, raceWithdrawal] = await Promise.all([
      request(app).post(`/api/v1/invoice-credit-requests/${raceId}/approve`).set(bearer(ctx.accountant.token)).send({ reason: 'Approved concurrently' }),
      request(app).post(`/api/v1/invoice-credit-requests/${raceId}/withdraw`).set(bearer(ctx.doctor.token)).send({}),
    ]);
    expect([raceApproval.status, raceWithdrawal.status].sort()).toEqual([200, 409]);
    const raceAfter = await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: raceId } });
    expect(['executed', 'withdrawn']).toContain(raceAfter.status);
    const raceCreditCount = await prisma.creditNote.count({ where: { invoice_id: invoiceId } });
    expect(raceCreditCount).toBe(raceAfter.status === 'executed' ? 1 : 0);
    const selfApproval = await request(app).post(`/api/v1/invoice-credit-requests/${id}/approve`).set(bearer(ctx.doctor.token)).send({});
    expect(selfApproval.status).toBe(403);
    expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id } })).status).toBe('pending');

    const episode = await prisma.careEpisode.findUniqueOrThrow({ where: { id: row.episode_id! } });
    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: ctx.accountant.id } });
    const teamApproval = await request(app).post(`/api/v1/invoice-credit-requests/${id}/approve`).set(bearer(ctx.accountant.token)).send({ reason: 'Should be outside team' });
    expect(teamApproval.status).toBe(403);
    const teamDecline = await request(app).post(`/api/v1/invoice-credit-requests/${declineId}/decline`).set(bearer(ctx.accountant.token))
      .send({ reason: 'Should also be outside team' });
    expect(teamDecline.status).toBe(403);
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'pending' });
    expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(raceCreditCount);
    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: ctx.receptionist.id } });

    const selfDecline = await request(app).post(`/api/v1/invoice-credit-requests/${declineId}/decline`).set(bearer(ctx.doctor.token))
      .send({ reason: 'Self decision should be rejected' });
    expect(selfDecline.status).toBe(403);
    expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: declineId } })).status).toBe('pending');
    const declined = await request(app).post(`/api/v1/invoice-credit-requests/${declineId}/decline`).set(bearer(ctx.accountant.token))
      .send({ reason: 'Supporting evidence is missing' });
    expect(declined.status).toBe(200);
    expect(declined.body.data).toMatchObject({ status: 'rejected', decided_by_id: ctx.accountant.id, decision_reason: 'Supporting evidence is missing' });
    const grantKey = { role_id: ctx.roles.doctor, permission_id: requestGrant.id };
    const originalGrant = await prisma.rolePermission.delete({ where: { role_id_permission_id: grantKey } });
    try {
      await request(app).post(`/api/v1/invoice-credit-requests/${withdrawId}/withdraw`).set(bearer(ctx.doctor.token)).send({}).expect(403);
      expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: withdrawId } })).toMatchObject({ status: 'pending' });
    } finally {
      await prisma.rolePermission.create({ data: originalGrant });
    }
    const withdrawn = await request(app).post(`/api/v1/invoice-credit-requests/${withdrawId}/withdraw`).set(bearer(ctx.doctor.token)).send({});
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.data).toMatchObject({ status: 'withdrawn', decided_by_id: ctx.doctor.id });
    expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(raceCreditCount);

    const approved = await request(app).post(`/api/v1/invoice-credit-requests/${id}/approve`).set(bearer(ctx.accountant.token)).send({ reason: 'Verified the correction' });
    expect(approved.status).toBe(200);
    expect(approved.body.data.credit_number).toBeDefined();
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'executed', decided_by_id: ctx.accountant.id, execution_reference: expect.any(String),
    });
    expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(raceCreditCount + 1);

    const aliasApproved = await request(app).post(`/api/v1/invoice-credit-requests/${aliasId}/approve`).set(bearer(ctx.accountant.token))
      .send({ reason: 'Verified the alias request' });
    expect(aliasApproved.status).toBe(200);
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: aliasId } })).toMatchObject({
      status: 'executed', decided_by_id: ctx.accountant.id,
    });
    expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(raceCreditCount + 2);

    const realNow = Date.now;
    let expiredId: string;
    try {
      jest.spyOn(Date, 'now').mockReturnValue(realNow() - 26 * 60 * 60 * 1000);
      const expiredSubmit = await request(app).post(`/api/v1/invoices/${invoiceId}/credit-notes`).set(bearer(ctx.doctor.token))
        .set('Idempotency-Key', 'strict-manual-credit-expired-01').send({ reason: 'Expired request', patient_amount: '1.00', insurer_amount: null });
      expect(expiredSubmit.status).toBe(201);
      expiredId = expiredSubmit.body.data.id as string;
    } finally {
      jest.restoreAllMocks();
    }
    const expiredApproval = await request(app).post(`/api/v1/invoice-credit-requests/${expiredId!}/approve`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Too late to approve' });
    expect(expiredApproval.status).toBe(409);
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: expiredId! } })).toMatchObject({ status: 'expired', request_type: 'manual_credit' });
    expect(await prisma.creditNote.count({ where: { invoice_id: invoiceId } })).toBe(raceCreditCount + 2);
  }, 60_000);
});
