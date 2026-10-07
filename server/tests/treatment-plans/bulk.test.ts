import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';

/** Spec §11 US7 (T061) — one planned item per selected tooth from the odontogram multi-select (FR-027). */
describe('treatment-plans: bulk tooth planning', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;
  let serviceId: string;
  let assistant: { userId: string; token: string };

  const createPlan = async (title = 'Bulk plan') => {
    const res = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title });
    return res.body.data as { id: string };
  };
  const addPhase = async (planId: string, name = 'Phase 1') => {
    const res = await request(app).post(`/api/v1/treatment-plans/${planId}/phases`).set(bearer(token)).send({ name });
    return res.body.data as { id: string };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-TPB-1', first_name: 'Bilal', last_name: 'Zaid', phone: '+966500004000' },
    });
    patientId = patient.id;
    const service = await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Fissure sealant', duration: 20, default_price: 60, dental_kind: 'sealant' } });
    serviceId = service.id;
    assistant = await createUserWithRoles(app, ctx, ['assistant'], 'assistant-tp-bulk@test.clinic');
  });
  afterAll(disconnectDb);

  it('creates one whole-tooth item per tooth number, recomputes totals and audits each item', async () => {
    const plan = await createPlan();
    const phase = await addPhase(plan.id);
    const res = await request(app)
      .post(`/api/v1/treatment-phases/${phase.id}/procedures/bulk`)
      .set(bearer(token))
      .send({ service_id: serviceId, tooth_numbers: [2, 3, 14, 15] });

    expect(res.status).toBe(201);
    const items = res.body.data.phases.flatMap((p: { procedures: unknown[] }) => p.procedures) as Array<{
      id: string; tooth_number: number; name: string; dental_kind: string; tooth_surfaces: string[]; estimated_price: string;
    }>;
    expect(items.length).toBe(4);
    for (const item of items) {
      expect(item.name).toBe('Fissure sealant');
      expect(item.dental_kind).toBe('sealant');
      expect(item.tooth_surfaces).toEqual([]);
      expect(Number(item.estimated_price)).toBe(60);
    }
    expect([2, 3, 14, 15].sort()).toEqual(items.map((i) => i.tooth_number).sort());
    expect(Number(res.body.data.total_estimated)).toBe(240);

    for (const item of items) {
      await waitForAudit({ entity_type: 'planned_procedure', entity_id: item.id, action: 'create' });
    }
  });

  it('rejects an invalid tooth, a duplicate tooth, or an empty list — adding nothing', async () => {
    const plan = await createPlan('Invalid bulk');
    const phase = await addPhase(plan.id);

    const invalid = await request(app)
      .post(`/api/v1/treatment-phases/${phase.id}/procedures/bulk`)
      .set(bearer(token))
      .send({ service_id: serviceId, tooth_numbers: [99] });
    expect(invalid.status).toBe(400);

    const duplicate = await request(app)
      .post(`/api/v1/treatment-phases/${phase.id}/procedures/bulk`)
      .set(bearer(token))
      .send({ service_id: serviceId, tooth_numbers: [2, 2] });
    expect(duplicate.status).toBe(400);

    const empty = await request(app)
      .post(`/api/v1/treatment-phases/${phase.id}/procedures/bulk`)
      .set(bearer(token))
      .send({ service_id: serviceId, tooth_numbers: [] });
    expect(empty.status).toBe(400);

    const check = await request(app).get(`/api/v1/treatment-plans/${plan.id}`).set(bearer(token));
    expect(check.body.data.phases.flatMap((p: { procedures: unknown[] }) => p.procedures).length).toBe(0);
  });

  it('refuses on a non-draft plan with plan_not_editable', async () => {
    const plan = await createPlan('Non-draft bulk');
    const phase = await addPhase(plan.id);
    await request(app).post(`/api/v1/treatment-phases/${phase.id}/procedures`).set(bearer(token)).send({ service_id: serviceId });
    await request(app).post(`/api/v1/treatment-plans/${plan.id}/present`).set(bearer(token));

    const res = await request(app)
      .post(`/api/v1/treatment-phases/${phase.id}/procedures/bulk`)
      .set(bearer(token))
      .send({ service_id: serviceId, tooth_numbers: [4] });
    expect(res.status).toBe(409);
  });

  it('refuses for a non-writer with 403', async () => {
    const plan = await createPlan('Assistant bulk');
    const phase = await addPhase(plan.id);
    const res = await request(app)
      .post(`/api/v1/treatment-phases/${phase.id}/procedures/bulk`)
      .set(bearer(assistant.token))
      .send({ service_id: serviceId, tooth_numbers: [5] });
    expect(res.status).toBe(403);
  });
});
