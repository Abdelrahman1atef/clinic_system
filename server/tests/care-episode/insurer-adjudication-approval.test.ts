jest.mock('../../src/config/env', () => ({
  ...jest.requireActual('../../src/config/env'),
  CARE_EPISODE_POLICY_MODE: 'strict',
}));

import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';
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
  throw new Error(`Expected ${expected} care-episode lock waiter(s) before timeout`);
};

describe('strict insurer adjudication approval', () => {
  let ctx: CycleContext;
  let companyId: string;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Adjudication Approval Insurer' } })).id;
    for (const [slug, resource, action] of [
      ['doctor', 'invoices', 'update'], ['doctor', 'care_episodes', 'financial_request'],
      ['accountant', 'invoices', 'update'], ['accountant', 'care_episodes', 'financial_decide'],
      ['receptionist', 'invoices', 'update'], ['receptionist', 'care_episodes', 'financial_decide'],
    ]) {
      const permission = await prisma.permission.findFirstOrThrow({ where: { resource, action } });
      const roleId = ctx.roles[slug as 'doctor' | 'accountant'];
      await prisma.rolePermission.upsert({
        where: { role_id_permission_id: { role_id: roleId, permission_id: permission.id } },
        update: { scope: 'all' },
        create: { organization_id: ctx.organizationId, role_id: roleId, permission_id: permission.id, scope: 'all' },
      });
    }
  }, 60_000);
  afterAll(disconnectDb);

  it('blocks direct episode-linked adjudication and executes the exact request once after independent approval', async () => {
    const patient = await prisma.patient.create({ data: {
      branch_id: ctx.branchId, patient_number: 'P-INS-ADJ-APPROVAL', first_name: 'Strict', last_name: 'Adjudication', phone: '+966500008868',
    } });
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Insurer adjudication' });
    const invoice = await prisma.invoice.create({ data: {
      organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patient.id, encounter_id: visit.id,
      insurance_company_id: companyId, invoice_date: new Date(), status: 'issued', file_type: 'insurance',
      bill_as: 'coverage', total: 100, insurer_total: 100, insurer_balance: 100,
      patient_total: 0, patient_balance: 0, created_by: ctx.doctor.id,
    } });
    const adjudication = { decision: 'transfer_to_patient', amount: '25.00', payer_reason: 'Coverage limit reached', contract_reference: 'POLICY-ADJ-25' };
    const direct = await request(app).post(`/api/v1/insurer-payments/adjudications/${invoice.id}`)
      .set(bearer(ctx.doctor.token)).set('Idempotency-Key', 'direct-adjudication-001').send(adjudication);
    expect(direct.status).toBe(409);
    expect(await prisma.insurerAdjudication.count({ where: { invoice_id: invoice.id } })).toBe(0);

    const submitted = await request(app).post(`/api/v1/insurer-payments/${invoice.id}/adjudication-requests`)
      .set(bearer(ctx.doctor.token)).set('Idempotency-Key', 'adjudication-approval-001').send({ ...adjudication, reason: 'Apply payer disposition after review' });
    expect(submitted.status).toBe(201);
    const requestId = submitted.body.data.id as string;
    expect(submitted.body.data).toMatchObject({ request_type: 'insurer_adjudication', status: 'pending', invoice_id: invoice.id });
    expect(await prisma.insurerAdjudication.count({ where: { invoice_id: invoice.id } })).toBe(0);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).patient_balance.toString()).toBe('0');

    const selfApproval = await request(app).post(`/api/v1/insurer-payments/adjudication-requests/${requestId}/approve`)
      .set(bearer(ctx.doctor.token)).send({});
    expect(selfApproval.status).toBe(403);

    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    const decisionGrant = await prisma.permission.findFirstOrThrow({ where: { resource: 'care_episodes', action: 'financial_decide' } });
    const approvalLocked = deferred();
    const releaseApproval = deferred();
    const approvalHolder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      approvalLocked.resolve();
      await releaseApproval.promise;
    }, { timeout: 60_000 });
    await approvalLocked.promise;
    const queuedApproval = request(app).post(`/api/v1/insurer-payments/adjudication-requests/${requestId}/approve`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Payer evidence verified' }).then((response) => response);
    try {
      await waitForEpisodeLockWaiters(1);
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM roles WHERE id = ${ctx.roles.accountant}::uuid FOR UPDATE`;
        await tx.rolePermission.delete({ where: { role_id_permission_id: { role_id: ctx.roles.accountant, permission_id: decisionGrant.id } } });
      });
      releaseApproval.resolve();
      await approvalHolder;
      expect((await queuedApproval).status).toBe(403);
      expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe('pending');
      expect(await prisma.insurerAdjudication.count({ where: { invoice_id: invoice.id } })).toBe(0);
    } finally {
      releaseApproval.resolve();
      await approvalHolder.catch(() => undefined);
      await queuedApproval.catch(() => undefined);
      await prisma.rolePermission.upsert({
        where: { role_id_permission_id: { role_id: ctx.roles.accountant, permission_id: decisionGrant.id } },
        update: { scope: 'all' },
        create: { organization_id: ctx.organizationId, role_id: ctx.roles.accountant, permission_id: decisionGrant.id, scope: 'all' },
      });
    }

    const requesterGrant = await prisma.permission.findFirstOrThrow({ where: { resource: 'care_episodes', action: 'financial_request' } });
    const requesterPermissionLocked = deferred();
    const releaseRequesterPermission = deferred();
    const requesterPermissionHolder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      requesterPermissionLocked.resolve();
      await releaseRequesterPermission.promise;
    }, { timeout: 60_000 });
    await requesterPermissionLocked.promise;
    const queuedWithoutRequesterGrant = request(app).post(`/api/v1/insurer-payments/adjudication-requests/${requestId}/approve`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Requester authority must remain valid' }).then((response) => response);
    try {
      await waitForEpisodeLockWaiters(1);
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM roles WHERE id = ${ctx.roles.doctor}::uuid FOR UPDATE`;
        await tx.rolePermission.delete({ where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: requesterGrant.id } } });
      });
      releaseRequesterPermission.resolve();
      await requesterPermissionHolder;
      expect((await queuedWithoutRequesterGrant).status).toBe(409);
      expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe('pending');
      expect(await prisma.insurerAdjudication.count({ where: { invoice_id: invoice.id } })).toBe(0);
    } finally {
      releaseRequesterPermission.resolve();
      await requesterPermissionHolder.catch(() => undefined);
      await queuedWithoutRequesterGrant.catch(() => undefined);
      await prisma.rolePermission.upsert({
        where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: requesterGrant.id } },
        update: { scope: 'all' },
        create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: requesterGrant.id, scope: 'all' },
      });
    }

    const approved = await request(app).post(`/api/v1/insurer-payments/adjudication-requests/${requestId}/approve`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Payer evidence verified' });
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe('executed');
    expect(await prisma.insurerAdjudication.count({ where: { invoice_id: invoice.id } })).toBe(1);
    const executedAdjudication = await prisma.insurerAdjudication.findFirstOrThrow({ where: { invoice_id: invoice.id } });
    expect(executedAdjudication.decision).toBe('transfer_to_patient');
    expect(executedAdjudication.amount.toString()).toBe('25');
    const settled = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id }, select: { patient_balance: true, insurer_balance: true } });
    expect(settled.patient_balance.toString()).toBe('25');
    expect(settled.insurer_balance.toString()).toBe('75');

    const replay = await request(app).post(`/api/v1/insurer-payments/adjudication-requests/${requestId}/approve`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Payer evidence verified' });
    expect(replay.status).toBe(409);
    expect(await prisma.insurerAdjudication.count({ where: { invoice_id: invoice.id } })).toBe(1);

    const closePayload = { decision: 'credit_loss', amount: '10.00', payer_reason: 'Not covered by policy', contract_reference: 'POLICY-CLOSE' };
    const rejectedRequest = await request(app).post(`/api/v1/insurer-payments/${invoice.id}/adjudication-requests`)
      .set(bearer(ctx.doctor.token)).set('Idempotency-Key', 'adjudication-reject-001').send({ ...closePayload, reason: 'Review this payer loss' });
    expect(rejectedRequest.status).toBe(201);
    const ownQueue = await request(app).get('/api/v1/insurer-payments/adjudication-requests/mine').set(bearer(ctx.doctor.token));
    expect(ownQueue.status).toBe(200);
    expect(ownQueue.body.data.map((row: { id: string }) => row.id)).toContain(rejectedRequest.body.data.id);
    const financeQueue = await request(app).get('/api/v1/insurer-payments/adjudication-requests').set(bearer(ctx.accountant.token));
    expect(financeQueue.status).toBe(200);
    expect(financeQueue.body.data.map((row: { id: string }) => row.id)).toContain(rejectedRequest.body.data.id);
    const rejected = await request(app).post(`/api/v1/insurer-payments/adjudication-requests/${rejectedRequest.body.data.id}/reject`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Payer loss requires another evidence review' });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data.status).toBe('rejected');

    const withdrawnRequest = await request(app).post(`/api/v1/insurer-payments/${invoice.id}/adjudication-requests`)
      .set(bearer(ctx.doctor.token)).set('Idempotency-Key', 'adjudication-withdraw-001')
      .send({ ...adjudication, reason: 'Payer disposition changed after request' });
    expect(withdrawnRequest.status).toBe(201);
    const withdrawn = await request(app).post(`/api/v1/insurer-payments/adjudication-requests/${withdrawnRequest.body.data.id}/withdraw`)
      .set(bearer(ctx.doctor.token)).send({});
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.data.status).toBe('withdrawn');
    expect(await prisma.insurerAdjudication.count({ where: { invoice_id: invoice.id } })).toBe(1);

    const auditRows = await prisma.auditLog.findMany({
      where: { organization_id: ctx.organizationId, entity_type: 'care_episode', entity_id: episode.id,
        description: { startsWith: 'insurer adjudication ' } },
      select: { user_id: true, description: true, changes: true },
    });
    for (const id of [requestId, rejectedRequest.body.data.id, withdrawnRequest.body.data.id]) {
      expect(auditRows).toContainEqual({
        user_id: ctx.doctor.id, description: 'insurer adjudication approval requested',
        changes: expect.objectContaining({ request_id: { before: null, after: id } }),
      });
    }
    expect(auditRows).toContainEqual({
      user_id: ctx.accountant.id, description: 'insurer adjudication request approved and executed',
      changes: expect.objectContaining({ request_id: { before: requestId, after: 'executed' },
        adjudication_id: { before: null, after: executedAdjudication.id } }),
    });
    expect(auditRows).toContainEqual({
      user_id: ctx.accountant.id, description: 'insurer adjudication request rejected',
      changes: expect.objectContaining({ request_id: { before: rejectedRequest.body.data.id, after: 'rejected' } }),
    });
    expect(auditRows).toContainEqual({
      user_id: ctx.doctor.id, description: 'insurer adjudication request withdrawn',
      changes: expect.objectContaining({ request_id: { before: withdrawnRequest.body.data.id, after: 'withdrawn' } }),
    });

    const otherBranch = await prisma.branch.create({ data: {
      organization_id: ctx.organizationId, name: 'Adjudication queue isolation', code: 'ADJ-OTHER', is_main: false,
    } });
    const otherPatient = await prisma.patient.create({ data: {
      branch_id: otherBranch.id, patient_number: 'P-INS-ADJ-OTHER', first_name: 'Other', last_name: 'Branch', phone: '+966500008869',
    } });
    const otherEncounter = await prisma.encounter.create({ data: {
      organization_id: ctx.organizationId, branch_id: otherBranch.id, patient_id: otherPatient.id,
      provider_id: ctx.doctor.id, created_by: ctx.doctor.id, encounter_number: `E-INS-ADJ-OTHER-${Date.now()}`, encounter_date: new Date(),
    } });
    const otherEpisode = await prisma.careEpisode.create({ data: {
      organization_id: ctx.organizationId, branch_id: otherBranch.id, patient_id: otherPatient.id, encounter_id: otherEncounter.id,
      responsible_provider_id: ctx.doctor.id, booked_provider_id: ctx.doctor.id,
    } });
    const otherInvoice = await prisma.invoice.create({ data: {
      organization_id: ctx.organizationId, branch_id: otherBranch.id, patient_id: otherPatient.id, encounter_id: otherEncounter.id,
      insurance_company_id: companyId, invoice_date: new Date(), status: 'issued', file_type: 'insurance',
      bill_as: 'coverage', total: 100, insurer_total: 100, insurer_balance: 100, patient_total: 0, patient_balance: 0, created_by: ctx.doctor.id,
    } });
    const hiddenPayload = { invoice_id: otherInvoice.id, adjudication: { ...adjudication, amount: '10.00' } };
    const hiddenRequest = await prisma.careFinancialRequest.create({ data: {
      organization_id: ctx.organizationId, branch_id: otherBranch.id, episode_id: otherEpisode.id, invoice_id: otherInvoice.id,
      request_type: 'insurer_adjudication', status: 'pending', payload: hiddenPayload, payload_hash: payloadHash(hiddenPayload),
      requester_id: ctx.doctor.id, requester_grants: [{ resource: 'invoices', action: 'update' }, { resource: 'care_episodes', action: 'financial_request' }],
      expected_episode_revision: otherEpisode.revision, idempotency_key: 'insurer-adjudication:branch-replay-001', reason: 'Other branch adjudication',
      expires_at: new Date(Date.now() + 60_000),
    } });
    const hiddenReplay = await request(app).post(`/api/v1/insurer-payments/${otherInvoice.id}/adjudication-requests`)
      .set(bearer(ctx.doctor.token)).set('Idempotency-Key', 'branch-replay-001')
      .send({ ...adjudication, amount: '10.00', reason: 'Other branch adjudication' });
    expect(hiddenReplay.status).toBe(404);
    const hiddenMine = await request(app).get('/api/v1/insurer-payments/adjudication-requests/mine').set(bearer(ctx.doctor.token));
    expect(hiddenMine.status).toBe(200);
    expect(hiddenMine.body.data.map((row: { id: string }) => row.id)).not.toContain(hiddenRequest.id);
    const hiddenFinanceQueue = await request(app).get('/api/v1/insurer-payments/adjudication-requests').set(bearer(ctx.receptionist.token));
    expect(hiddenFinanceQueue.status).toBe(200);
    expect(hiddenFinanceQueue.body.data.map((row: { id: string }) => row.id)).not.toContain(hiddenRequest.id);
    const outsideBranchReject = await request(app).post(`/api/v1/insurer-payments/adjudication-requests/${hiddenRequest.id}/reject`)
      .set(bearer(ctx.receptionist.token)).send({ reason: 'Cannot review outside branch' });
    expect(outsideBranchReject.status).toBe(404);
    expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: hiddenRequest.id } })).status).toBe('pending');
  });
});
