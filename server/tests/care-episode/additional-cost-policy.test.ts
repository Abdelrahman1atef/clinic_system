jest.mock('../../src/config/env', () => ({
  ...jest.requireActual('../../src/config/env'),
  CARE_EPISODE_POLICY_MODE: 'strict',
}));

import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { ADMIN_PASSWORD, bearer, loginAs } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
};

const waitForLockWaiters = async (expected: number) => {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const rows = await prisma.$queryRaw<{ count: bigint }[]>`SELECT COUNT(*) AS count FROM pg_locks WHERE NOT granted`;
    if (Number(rows[0]?.count ?? 0n) >= expected) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Expected ${expected} episode lock waiter(s) before timeout`);
};

describe('strict visit-linked additional-cost approval', () => {
  let ctx: CycleContext;
  let serviceId: string;

  const post = (token: string, path: string, body: Record<string, unknown>) =>
    request(app).post(`/api/v1/${path}`).set(bearer(token)).send(body);

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    const takeover = await prisma.permission.findFirstOrThrow({ where: { resource: 'care_episodes', action: 'takeover' } });
    await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: takeover.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: takeover.id, scope: 'all' },
    });
    const invoiceUpdate = await prisma.permission.findFirstOrThrow({ where: { resource: 'invoices', action: 'update' } });
    await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.accountant, permission_id: invoiceUpdate.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.accountant, permission_id: invoiceUpdate.id, scope: 'all' },
    });
    const additionalCostApprove = await prisma.permission.findFirstOrThrow({ where: { resource: 'additional_costs', action: 'approve' } });
    await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.receptionist, permission_id: additionalCostApprove.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.receptionist, permission_id: additionalCostApprove.id, scope: 'all' },
    });
    serviceId = (await prisma.service.create({ data: {
      branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Crown', duration: 60, default_price: 350,
    } })).id;
  }, 60_000);
  afterAll(disconnectDb);

  it('captures the episode revision and refuses approval after responsibility changes', async () => {
    const patient = await prisma.patient.create({ data: {
      branch_id: ctx.branchId, patient_number: 'P-STRICT-EXTRA-COST', first_name: 'Strict', last_name: 'Cost', phone: '+966500008877',
    } });
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Additional treatment' });
    const made = await post(ctx.doctor.token, 'treatment-plans', { patient_id: patient.id, title: 'Crowns' });
    const planId = made.body.data.id as string;
    const phase = await post(ctx.doctor.token, `treatment-plans/${planId}/phases`, { name: 'Prepare' });
    await post(ctx.doctor.token, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId });
    await post(ctx.doctor.token, `treatment-plans/${planId}/present`, {});
    expect((await post(ctx.doctor.token, `treatment-plans/${planId}/accept`, { acknowledgment_method: 'verbal' })).status).toBe(200);

    const episode = await prisma.careEpisode.findUniqueOrThrow({ where: { encounter_id: visit.id } });
    const created = await post(ctx.doctor.token, `treatment-plans/${planId}/additional-costs`, {
      kind: 'extra_procedure', encounter_id: visit.id, description: 'Additional crown',
      clinical_reason: 'The fracture extends under the existing restoration', proposed_amount: '400.00',
    });
    if (created.status !== 201) throw new Error(`request ${created.status}: ${JSON.stringify(created.body)}`);
    const requestId = created.body.data.id as string;
    expect((await prisma.additionalCostRequest.findUniqueOrThrow({ where: { id: requestId } })).expected_episode_revision).toBe(episode.revision);
    expect((await post(ctx.doctor.token, `additional-costs/${requestId}/consent`, {
      outcome: 'agreed', given_by: 'patient', method: 'in_person',
    })).status).toBe(200);

    await prisma.careEpisode.update({ where: { encounter_id: visit.id }, data: { responsible_receptionist_id: ctx.receptionist.id } });
    const teamDecision = await post(ctx.receptionist.token, `additional-costs/${requestId}/decision`, { decision: 'approved' });
    expect(teamDecision.status).toBe(403);
    expect(await prisma.plannedProcedure.count({ where: { additional_cost_request_id: requestId } })).toBe(0);
    expect((await prisma.additionalCostRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe('pending_financial_approval');

    const takeover = await post(ctx.otherDoctor.token, `care-episodes/encounters/${visit.id}/takeover`, {
      expected_revision: episode.revision, idempotency_key: 'additional-cost-takeover-0001',
      reason: 'Covering an urgent provider absence', confirm: true,
    });
    expect(takeover.status).toBe(200);
    expect((await prisma.additionalCostRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe('invalidated');
    const decision = await post(ctx.accountant.token, `additional-costs/${requestId}/decision`, { decision: 'approved' });
    expect(decision.status).toBe(409);
    expect(await prisma.plannedProcedure.count({ where: { additional_cost_request_id: requestId } })).toBe(0);
    expect((await prisma.additionalCostRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe('invalidated');
  });

  it('enforces waiver-request permission and fails closed on insurer allocations while approval workflows are incomplete', async () => {
    const paymentCount = await prisma.insurerPayment.count({ where: { organization_id: ctx.organizationId } });
    const waive = await post(ctx.accountant.token, `encounters/${randomUUID()}/no-charge`, { note: 'Approved courtesy waiver' });
    expect(waive.status).toBe(403);
    const allocation = await post(ctx.accountant.token, 'insurer-payments', {
      insurance_company_id: randomUUID(), amount: '10.00', method: 'bank_transfer',
      allocations: [{ invoice_id: randomUUID(), amount: '10.00' }],
    });
    expect(allocation.status).toBe(409);
    expect(await prisma.insurerPayment.count({ where: { organization_id: ctx.organizationId } })).toBe(paymentCount);
  });

  it('serializes desk handover ahead of a queued additional-cost approval and prevents the plan effect', async () => {
    const patient = await prisma.patient.create({ data: {
      branch_id: ctx.branchId, patient_number: 'P-STRICT-EXTRA-COST-HANDOVER', first_name: 'Desk', last_name: 'Race', phone: '+966500008875',
    } });
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Approval handover race' });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: ctx.receptionist.id, status: 'active' } });
    const plan = await post(ctx.doctor.token, 'treatment-plans', { patient_id: patient.id, title: 'Handover race plan' });
    const phase = await post(ctx.doctor.token, `treatment-plans/${plan.body.data.id}/phases`, { name: 'Prepare' });
    await post(ctx.doctor.token, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId });
    await post(ctx.doctor.token, `treatment-plans/${plan.body.data.id}/present`, {});
    expect((await post(ctx.doctor.token, `treatment-plans/${plan.body.data.id}/accept`, { acknowledgment_method: 'verbal' })).status).toBe(200);
    const requestResponse = await post(ctx.doctor.token, `treatment-plans/${plan.body.data.id}/additional-costs`, {
      kind: 'extra_procedure', encounter_id: visit.id, description: 'Handover race crown',
      clinical_reason: 'The existing restoration needs an additional surface', proposed_amount: '450.00',
    });
    expect(requestResponse.status).toBe(201);
    const requestId = requestResponse.body.data.id as string;
    expect((await post(ctx.doctor.token, `additional-costs/${requestId}/consent`, {
      outcome: 'agreed', given_by: 'patient', method: 'in_person',
    })).status).toBe(200);

    const incomingEmail = 'receptionist-additional-cost-race@test.clinic';
    const incoming = await prisma.user.create({ data: {
      organization_id: ctx.organizationId, branch_id: ctx.branchId, email: incomingEmail,
      password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: 'Incoming', last_name: 'Receptionist', is_provider: false,
      user_roles: { create: [{ role_id: ctx.roles.receptionist }] },
    } });
    const incomingToken = await loginAs(app, incomingEmail);
    for (const action of ['handover_desk', 'accept_transfer'] as const) {
      const grant = await prisma.permission.findFirstOrThrow({ where: { resource: 'care_episodes', action } });
      await prisma.rolePermission.upsert({
        where: { role_id_permission_id: { role_id: ctx.roles.receptionist, permission_id: grant.id } },
        update: { scope: 'all' },
        create: { organization_id: ctx.organizationId, role_id: ctx.roles.receptionist, permission_id: grant.id, scope: 'all' },
      });
    }
    const handover = await request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/desk-handovers`)
      .set(bearer(ctx.receptionist.token)).send({
        expected_revision: episode.revision, target_user_id: incoming.id,
        idempotency_key: 'additional-cost-approval-handover-0001',
        reason_category: 'coverage', reason: 'Transfer the desk assignment before pending approval',
      });
    expect(handover.status).toBe(200);
    const offerId = handover.body.data.id as string;

    const locked = deferred();
    const release = deferred();
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
    }, { timeout: 60_000 });
    await locked.promise;

    const pending: Promise<unknown>[] = [];
    try {
      const accept = request(app).post(`/api/v1/care-episodes/transfers/${offerId}/accept`)
        .set(bearer(incomingToken)).send({});
      pending.push(accept);
      const earlyAccept = await Promise.race([
        accept.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyAccept) throw new Error(`Handover acceptance returned before the episode unlock: ${earlyAccept.response.status} ${JSON.stringify(earlyAccept.response.body)}`);
      await waitForLockWaiters(1);
      const approval = request(app).post(`/api/v1/additional-costs/${requestId}/decision`)
        .set(bearer(ctx.accountant.token)).send({ decision: 'approved' });
      pending.push(approval);
      const earlyApproval = await Promise.race([
        approval.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyApproval) throw new Error(`Additional-cost decision returned before the episode unlock: ${earlyApproval.response.status} ${JSON.stringify(earlyApproval.response.body)}`);
      await waitForLockWaiters(2);

      release.resolve();
      await holder;
      const [accepted, decided] = await Promise.all([accept, approval]);
      expect(accepted.status).toBe(200);
      expect(decided.status).toBe(409);
      expect(await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } }))
        .toMatchObject({ responsible_receptionist_id: incoming.id, revision: episode.revision + 1 });
      expect((await prisma.additionalCostRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe('invalidated');
      expect(await prisma.plannedProcedure.count({ where: { additional_cost_request_id: requestId } })).toBe(0);
    } catch (error) {
      release.resolve();
      await holder.catch(() => undefined);
      await Promise.all(pending.map((promise) => promise.catch(() => undefined)));
      throw error;
    }
  }, 45_000);

  it('serializes takeover ahead of a queued additional-cost approval without creating its planned procedure', async () => {
    const patient = await prisma.patient.create({ data: {
      branch_id: ctx.branchId, patient_number: 'P-STRICT-EXTRA-COST-RACE', first_name: 'Race', last_name: 'Cost', phone: '+966500008876',
    } });
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Approval lock race' });
    const plan = await post(ctx.doctor.token, 'treatment-plans', { patient_id: patient.id, title: 'Race crown' });
    const phase = await post(ctx.doctor.token, `treatment-plans/${plan.body.data.id}/phases`, { name: 'Prepare' });
    await post(ctx.doctor.token, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId });
    await post(ctx.doctor.token, `treatment-plans/${plan.body.data.id}/present`, {});
    expect((await post(ctx.doctor.token, `treatment-plans/${plan.body.data.id}/accept`, { acknowledgment_method: 'verbal' })).status).toBe(200);
    const created = await post(ctx.doctor.token, `treatment-plans/${plan.body.data.id}/additional-costs`, {
      kind: 'extra_procedure', encounter_id: visit.id, description: 'Race crown',
      clinical_reason: 'The tooth needs another restoration', proposed_amount: '425.00',
    });
    expect(created.status).toBe(201);
    const requestId = created.body.data.id as string;
    expect((await post(ctx.doctor.token, `additional-costs/${requestId}/consent`, {
      outcome: 'agreed', given_by: 'patient', method: 'in_person',
    })).status).toBe(200);
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });

    const locked = deferred();
    const release = deferred();
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
    }, { timeout: 60_000 });
    await locked.promise;
    await redis.del(`rl:care-episode-takeover:${ctx.otherDoctor.id}`);
    setLimitOverride('care-episode-takeover', 100);
    const pending: Promise<unknown>[] = [];
    try {
      const takeover = request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/takeover`)
        .set(bearer(ctx.otherDoctor.token)).send({
          expected_revision: episode.revision,
          idempotency_key: 'additional-cost-approval-takeover-race-0001',
          reason: 'Take over before pending financial approval',
          confirm: true,
        });
      pending.push(takeover);
      const earlyTakeover = await Promise.race([
        takeover.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyTakeover) throw new Error(`Takeover returned before episode unlock: ${earlyTakeover.response.status} ${JSON.stringify(earlyTakeover.response.body)}`);
      await waitForLockWaiters(1);
      const approval = request(app).post(`/api/v1/additional-costs/${requestId}/decision`)
        .set(bearer(ctx.accountant.token)).send({ decision: 'approved' });
      pending.push(approval);
      const earlyApproval = await Promise.race([
        approval.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyApproval) throw new Error(`Approval returned before episode unlock: ${earlyApproval.response.status} ${JSON.stringify(earlyApproval.response.body)}`);
      await waitForLockWaiters(2);
      const withdrawal = request(app).post(`/api/v1/additional-costs/${requestId}/withdraw`)
        .set(bearer(ctx.doctor.token)).send({});
      pending.push(withdrawal);
      const earlyWithdrawal = await Promise.race([
        withdrawal.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyWithdrawal) throw new Error(`Withdrawal returned before episode unlock: ${earlyWithdrawal.response.status} ${JSON.stringify(earlyWithdrawal.response.body)}`);
      await waitForLockWaiters(3);

      release.resolve();
      await holder;
      const [taken, decided, withdrawn] = await Promise.all([takeover, approval, withdrawal]);
      expect(taken.status).toBe(200);
      expect(decided.status).toBe(409);
      expect(withdrawn.status).toBe(409);
      expect((await prisma.additionalCostRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe('invalidated');
      expect(await prisma.plannedProcedure.count({ where: { additional_cost_request_id: requestId } })).toBe(0);
    } catch (error) {
      release.resolve();
      await holder.catch(() => undefined);
      await Promise.all(pending.map((promise) => promise.catch(() => undefined)));
      setLimitOverride('care-episode-takeover', undefined);
      throw error;
    }
    setLimitOverride('care-episode-takeover', undefined);
  }, 45_000);
});
