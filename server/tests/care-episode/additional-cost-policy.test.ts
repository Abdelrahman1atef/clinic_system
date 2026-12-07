jest.mock('../../src/config/env', () => ({
  ...jest.requireActual('../../src/config/env'),
  CARE_EPISODE_POLICY_MODE: 'strict',
}));

import { randomUUID } from 'node:crypto';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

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
});
