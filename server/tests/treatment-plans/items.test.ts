import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { msg, msgWith } from '../setup/i18n';
import { startAudit, waitForAudit } from '../setup/audit';

/** Spec §11 US1 phase/item builder (T022). */
describe('treatment-plans: items', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;
  let serviceId: string;

  const createPlan = async (title = 'Draft plan') => {
    const res = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title });
    return res.body.data as { id: string };
  };
  const addPhase = async (planId: string, name = 'Phase 1') => {
    const res = await request(app).post(`/api/v1/treatment-plans/${planId}/phases`).set(bearer(token)).send({ name });
    return res.body.data as { id: string; phase_number: number };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
    const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-TPI-1', first_name: 'Sara', last_name: 'Ali', phone: '+966500001000' } });
    patientId = patient.id;
    const service = await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Composite filling', duration: 45, default_price: 350, dental_kind: 'filling' } });
    serviceId = service.id;
  });
  afterAll(disconnectDb);

  it('numbers phases 1, 2, renames and re-orders them', async () => {
    const plan = await createPlan();
    const p1 = await addPhase(plan.id, 'Restorative');
    const p2 = await addPhase(plan.id, 'Surgical');
    expect(p1.phase_number).toBe(1);
    expect(p2.phase_number).toBe(2);

    const renamed = await request(app).put(`/api/v1/treatment-phases/${p1.id}`).set(bearer(token)).send({ name: 'Restorative work' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data.name).toBe('Restorative work');

    const reordered = await request(app).put(`/api/v1/treatment-phases/${p2.id}`).set(bearer(token)).send({ sort_order: 1 });
    expect(reordered.status).toBe(200);
    expect(reordered.body.data.sort_order).toBe(1);
  });

  it('prices a service item, and totals follow the FR-005 formula', async () => {
    const plan = await createPlan();
    const phase = await addPhase(plan.id);
    const res = await request(app)
      .post(`/api/v1/treatment-phases/${phase.id}/procedures`)
      .set(bearer(token))
      .send({ service_id: serviceId, tooth_number: 14, tooth_surfaces: ['M', 'O'], discount: 50 });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('planned');
    expect(res.body.data.name).toBe('Composite filling');
    expect(res.body.data.dental_kind).toBe('filling');
    expect(res.body.data.final_price).toBe('300.00');
    expect(res.body.data.plan.total_estimated).toBe('300.00');
    expect(res.body.data.plan.total_final).toBe('300.00');

    await request(app).put(`/api/v1/treatment-plans/${plan.id}`).set(bearer(token)).send({ total_discount: 30 });
    const reloaded = await request(app).get(`/api/v1/treatment-plans/${plan.id}`).set(bearer(token));
    expect(reloaded.body.data.total_final).toBe('270.00');
  });

  it('requires name + estimated_price for a standalone item', async () => {
    const plan = await createPlan();
    const phase = await addPhase(plan.id);
    const ok = await request(app).post(`/api/v1/treatment-phases/${phase.id}/procedures`).set(bearer(token)).send({ name: 'Custom whitening', estimated_price: 200 });
    expect(ok.status).toBe(201);

    const missing = await request(app).post(`/api/v1/treatment-phases/${phase.id}/procedures`).set(bearer(token)).send({ name: 'No price' });
    expect(missing.status).toBe(400);
  });

  it('field-errors: discount over price, plan discount over total, bad tooth/surface, non-provider provider_id, kind dropped without a tooth', async () => {
    const plan = await createPlan();
    const phase = await addPhase(plan.id);

    const overDiscount = await request(app).post(`/api/v1/treatment-phases/${phase.id}/procedures`).set(bearer(token)).send({ name: 'X', estimated_price: 100, discount: 150 });
    expect(overDiscount.status).toBe(400);
    expect(overDiscount.body.message).toBe(msg('errors.discount_exceeds_price'));

    const item = await request(app).post(`/api/v1/treatment-phases/${phase.id}/procedures`).set(bearer(token)).send({ name: 'Y', estimated_price: 100 });
    const planOverDiscount = await request(app).put(`/api/v1/treatment-plans/${plan.id}`).set(bearer(token)).send({ total_discount: 500 });
    expect(planOverDiscount.status).toBe(409);
    expect(planOverDiscount.body.message).toBe(msg('errors.plan_discount_exceeds_total'));
    // 013 B011-2: the refusal lands on the plan form's field.
    expect(planOverDiscount.body.error).toEqual([{ field: 'total_discount', message: msg('errors.plan_discount_exceeds_total') }]);

    const badTooth = await request(app).post(`/api/v1/treatment-phases/${phase.id}/procedures`).set(bearer(token)).send({ name: 'Z', estimated_price: 50, tooth_number: 56 });
    expect(badTooth.status).toBe(400);

    const badSurface = await request(app).post(`/api/v1/treatment-phases/${phase.id}/procedures`).set(bearer(token)).send({ name: 'Molar work', estimated_price: 50, tooth_number: 14, tooth_surfaces: ['I'] });
    expect(badSurface.status).toBe(400);
    expect(badSurface.body.message).toBe(msg('errors.surface_not_on_tooth'));

    const nonProvider = await request(app).post(`/api/v1/treatment-phases/${phase.id}/procedures`).set(bearer(token)).send({ name: 'W', estimated_price: 50, provider_id: patientId });
    expect(nonProvider.status).toBe(400);

    const noTooth = await request(app).post(`/api/v1/treatment-phases/${phase.id}/procedures`).set(bearer(token)).send({ name: 'V', estimated_price: 50, dental_kind: 'filling' });
    expect(noTooth.status).toBe(201);
    expect(noTooth.body.data.dental_kind).toBeNull();

    await request(app).delete(`/api/v1/planned-procedures/${item.body.data.id}`).set(bearer(token));
  });

  it('draft edits: every field editable, item delete soft-deletes and recomputes, phase delete cascades', async () => {
    const plan = await createPlan();
    const phase = await addPhase(plan.id);
    const created = await request(app).post(`/api/v1/treatment-phases/${phase.id}/procedures`).set(bearer(token)).send({ name: 'Editable', estimated_price: 100 });
    const itemId = created.body.data.id as string;

    const updated = await request(app).put(`/api/v1/planned-procedures/${itemId}`).set(bearer(token)).send({ name: 'Renamed', estimated_price: 120, discount: 20, notes: 'note' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.name).toBe('Renamed');
    expect(updated.body.data.final_price).toBe('100.00');

    const removed = await request(app).delete(`/api/v1/planned-procedures/${itemId}`).set(bearer(token));
    expect(removed.status).toBe(200);
    expect(removed.body.data.id).toBe(itemId);
    const row = await prisma.plannedProcedure.findUnique({ where: { id: itemId } });
    expect(row?.deleted_at).not.toBeNull();
    const reloaded = await request(app).get(`/api/v1/treatment-plans/${plan.id}`).set(bearer(token));
    expect(reloaded.body.data.total_estimated).toBe('0.00');

    const phase2 = await addPhase(plan.id, 'Phase to remove');
    await request(app).post(`/api/v1/treatment-phases/${phase2.id}/procedures`).set(bearer(token)).send({ name: 'A', estimated_price: 10 });
    await request(app).post(`/api/v1/treatment-phases/${phase2.id}/procedures`).set(bearer(token)).send({ name: 'B', estimated_price: 10 });
    const removePhase = await request(app).delete(`/api/v1/treatment-phases/${phase2.id}`).set(bearer(token));
    expect(removePhase.status).toBe(200);
    const finalPlan = await request(app).get(`/api/v1/treatment-plans/${plan.id}`).set(bearer(token));
    expect(finalPlan.body.data.phases.find((p: { id: string }) => p.id === phase2.id)).toBeUndefined();
  });

  it('enforces the discount bound (FR-005/R8) and refuses scheduled_date on a draft item', async () => {
    const plan = await createPlan();
    const phase = await addPhase(plan.id);
    const a = await request(app).post(`/api/v1/treatment-phases/${phase.id}/procedures`).set(bearer(token)).send({ name: 'A', estimated_price: 100 });
    const b = await request(app).post(`/api/v1/treatment-phases/${phase.id}/procedures`).set(bearer(token)).send({ name: 'B', estimated_price: 100 });
    await request(app).put(`/api/v1/treatment-plans/${plan.id}`).set(bearer(token)).send({ total_discount: 150 });

    const removeB = await request(app).delete(`/api/v1/planned-procedures/${b.body.data.id}`).set(bearer(token));
    expect(removeB.status).toBe(409);
    expect(removeB.body.message).toBe(msg('errors.plan_discount_exceeds_total'));

    const lowerA = await request(app).put(`/api/v1/planned-procedures/${a.body.data.id}`).set(bearer(token)).send({ estimated_price: 100, discount: 60 });
    expect(lowerA.status).toBe(409);
    expect(lowerA.body.message).toBe(msg('errors.plan_discount_exceeds_total'));

    const scheduled = await request(app).put(`/api/v1/planned-procedures/${a.body.data.id}`).set(bearer(token)).send({ scheduled_date: '2020-01-01' });
    expect(scheduled.status).toBe(409);
    expect(scheduled.body.message).toBe(msgWith('errors.plan_not_editable', { status: 'draft' }));
  });

  it('response shape: item create/update return ItemResult', async () => {
    const plan = await createPlan();
    const phase = await addPhase(plan.id);
    const created = await request(app).post(`/api/v1/treatment-phases/${phase.id}/procedures`).set(bearer(token)).send({ name: 'Shape', estimated_price: 50 });
    expect(created.body.data.id).toBeDefined();
    expect(created.body.data.plan).toMatchObject({ id: plan.id, status: 'draft' });
  });

  it('audits: item id on create, item-only diff on update, cascade deletes on phase removal', async () => {
    const plan = await createPlan();
    const phase = await addPhase(plan.id);
    const created = await request(app).post(`/api/v1/treatment-phases/${phase.id}/procedures`).set(bearer(token)).send({ name: 'Audited', estimated_price: 50 });
    const itemId = created.body.data.id as string;

    const createLog = await waitForAudit({ entity_type: 'planned_procedure', entity_id: itemId, action: 'create' });
    expect(createLog).toBeTruthy();

    await request(app).put(`/api/v1/planned-procedures/${itemId}`).set(bearer(token)).send({ discount: 10 });
    const updateLog = await waitForAudit({ entity_type: 'planned_procedure', entity_id: itemId, action: 'update' });
    expect(updateLog).toBeTruthy();
    const changes = updateLog!.changes as Record<string, unknown>;
    expect(Object.keys(changes)).toContain('discount');
    expect(Object.keys(changes)).not.toContain('status');

    const phase2 = await addPhase(plan.id, 'Cascade phase');
    const i1 = await request(app).post(`/api/v1/treatment-phases/${phase2.id}/procedures`).set(bearer(token)).send({ name: 'C1', estimated_price: 10 });
    const i2 = await request(app).post(`/api/v1/treatment-phases/${phase2.id}/procedures`).set(bearer(token)).send({ name: 'C2', estimated_price: 10 });
    await request(app).delete(`/api/v1/treatment-phases/${phase2.id}`).set(bearer(token));
    await waitForAudit({ entity_type: 'treatment_phase', entity_id: phase2.id, action: 'delete' });
    await waitForAudit({ entity_type: 'planned_procedure', entity_id: i1.body.data.id, action: 'delete' });
    await waitForAudit({ entity_type: 'planned_procedure', entity_id: i2.body.data.id, action: 'delete' });
    const deleteLogs = await prisma.auditLog.findMany({ where: { entity_type: 'planned_procedure', action: 'delete', entity_id: { in: [i1.body.data.id, i2.body.data.id] } } });
    expect(deleteLogs).toHaveLength(2);

    const phaseDeleteLog = await prisma.auditLog.findFirst({ where: { entity_type: 'treatment_phase', entity_id: phase2.id, action: 'delete' } });
    expect(phaseDeleteLog).toBeTruthy();
  });
});
